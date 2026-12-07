-- One execution accounts for every attributed behavior and one group terminal.
-- Rule versions partition the hourly counts. An old SQL row replayed after a
-- review cannot be charged to the new rule.
local p = 'xy:enc:budget:'
local op, group = ARGV[1], ARGV[2]
local now = tonumber(redis.call('TIME')[1])
local hour = math.floor(now / 3600)
local rules = cjson.decode(ARGV[3])
local versions, starts = {}, {}
local function suffix(b) return b .. ':' .. group end
local function bucket(b, v, h) return p .. suffix(b) .. ':' .. h .. ':v' .. v end
local function add(key, expires)
    redis.call('INCR', key)
    redis.call('EXPIREAT', key, expires)
end
for _, b in ipairs(rules) do
    local rule = redis.call('HMGET', p .. 'rule:' .. suffix(b), 'version', 'start')
    versions[b], starts[b] = rule[1] or '1', tonumber(rule[2] or '0')
end
local modified = false
if op == 'count' then
    local at = tonumber(ARGV[9])
    local eventHour = math.floor(at / 3600000)
    if eventHour < hour - 167 or eventHour > hour then return '[]' end
    local expires = (eventHour + 192) * 3600
    local mode = redis.call('HGET',p .. 'grants','mode')
    local enforce = ARGV[8] == 'enforce' and mode == 'enforce'
    local evaluation = table.concat({ARGV[4],ARGV[5],ARGV[6],ARGV[7],enforce and 'enforce' or 'observe',hour},':')
    local events = cjson.decode(ARGV[10])
    local membership = {}
    for _, event in ipairs(events) do
        local b, digest = event[1], event[2]
        local evidence = cjson.encode({group=group,rule_version=tonumber(versions[b]),action=event[4],outcome=event[5],at=at})
        if (event[3]==0 or event[3]==tonumber(versions[b])) and at >= starts[b] then
            membership[#membership+1] = b .. '=' .. versions[b]
            if redis.call('SET', p .. 'event:' .. digest .. ':v' .. versions[b], evidence, 'NX', 'EXAT', expires) then
                add(bucket(b,versions[b],eventHour),expires)
                modified = true
            end
        end
    end
    if #membership > 0 and redis.call('SET',p .. 'group-event:' .. ARGV[11],'1','NX','EXAT',expires) then
        -- Keep only the bounded set of attribution/version combinations per
        -- hour. After one rule restarts, a request still charged to another
        -- live rule continues to count exactly once in the group total.
        table.sort(membership)
        local key = p .. 'group:' .. group .. ':' .. eventHour
        redis.call('HINCRBY',key,table.concat(membership,','),1)
        redis.call('EXPIREAT',key,expires)
    end
    -- Re-evaluate on a replay after a mode/threshold change or another
    -- behavior's enablement. Dedupe only the increments.
    if not modified then
        local previous = redis.call('GET',p .. 'evaluated:' .. group)
        if previous == evaluation then return '[]' end
    end
    redis.call('SET',p .. 'evaluated:' .. group,evaluation,'EX',300)
end
local function sum(b, v)
    local keys = {}
    for i = hour-167,hour do keys[#keys+1] = bucket(b,v,i) end
    local total = 0
    for _, n in ipairs(redis.call('MGET',unpack(keys))) do total = total + tonumber(n or '0') end
    return total
end
local counts, total = {}, 0
for _, b in ipairs(rules) do
    counts[b] = sum(b,versions[b])
end
for h = hour-167,hour do
    local fields = redis.call('HGETALL',p .. 'group:' .. group .. ':' .. h)
    for i = 1,#fields,2 do
        for b,v in string.gmatch(fields[i],'([a-z_]+)=(%d+)') do
            if versions[b] == v then
                total = total + tonumber(fields[i+1])
                break
            end
        end
    end
end
local share = tonumber(ARGV[6]) > 0 and total > tonumber(ARGV[6]) * tonumber(ARGV[5])
local statuses, crossing = {}, {}
for _, b in ipairs(rules) do
    local limit = tonumber(ARGV[4])
    local reason = 'behavior_limit'
    if b == 'current_task_protection' then
        limit,reason = tonumber(ARGV[7]),'child_terminal'
    end
    local over = counts[b] > limit
    if not over and share then
        local enabled = math.max(tonumber(redis.call('GET',p .. 'enabled:' .. suffix(b)) or '0'),
                                 tonumber(redis.call('GET',p .. 'enabled:' .. b .. ':0') or '0'))
        over = counts[b] > 0 or enabled >= (hour-167)*3600
        reason = 'group_share'
    end
    local key = p .. 'lock:' .. suffix(b)
    local lock = redis.call('GET',key)
    if op == 'count' and over then
        local locked = false
        if ARGV[8] == 'enforce' and redis.call('HGET',p .. 'grants','mode') == 'enforce' and b ~= 'gemini_corrupted_signature' and not lock then
            lock = cjson.encode({rule_version=tonumber(versions[b]),locked_at=now,earliest_review_at=now+604800,reason=reason})
            redis.call('SET',key,lock)
            redis.call('SADD',p .. 'locked:' .. b,group)
            redis.call('XADD',p .. 'audit','*','action','budget_locked','behavior',b,'group',group,'version',versions[b],'reason',reason,'event',ARGV[11])
            locked = true
        end
        if locked or redis.call('SET',p .. 'alert:' .. suffix(b) .. ':' .. versions[b] .. ':' .. reason,'1','NX','EX',3600) then
            crossing[#crossing+1]={behavior=b,version=tonumber(versions[b]),reason=reason,locked=locked}
        end
    end
    if op == 'read' then
        statuses[b]={rule_version=tonumber(versions[b]),count=counts[b],remaining=limit-counts[b]}
        if lock then statuses[b].lock=cjson.decode(lock) end
    end
end
if op == 'read' then return cjson.encode({group_terminals=total,behaviors=statuses}) end
if #crossing == 0 then return '[]' end
return cjson.encode(crossing)
