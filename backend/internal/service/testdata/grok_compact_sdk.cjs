const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const [sdk, directory] = process.argv.slice(2);
const OpenAI = require(sdk).default;

function client(body, type, status) {
  return new OpenAI({
    apiKey: 'fixture-key',
    baseURL: 'https://upstream.example/v1',
    maxRetries: 0,
    fetch: async () => new Response(body, { status, headers: { 'Content-Type': type } }),
  });
}

async function main() {
  for (const name of ['completed', 'failed', 'incomplete', 'canceled', 'cancelled']) {
    const completion = name === 'completed';
    const eventType = name === 'incomplete' ? 'response.incomplete'
      : completion ? 'response.completed' : 'response.failed';
    const sse = fs.readFileSync(path.join(directory, name + '.sse'), 'utf8');
    const stream = client(sse, 'text/event-stream', 200)
      .responses.stream({ model: 'fixture', input: 'fixture' });
    const events = [];
    stream.on('event', event => events.push(event));
    const final = await stream.finalResponse();
    assert.equal(events[0].type, 'response.created');
    const terminal = events.at(-1);
    assert.equal(terminal.type, eventType);
    assert.equal(terminal.response.id, events[0].response.id);
    assert.equal(terminal.response.status, name);
    if (completion) {
      assert.equal(final.output[0].type, 'compaction');
    } else if (name === 'incomplete') {
      assert.equal(terminal.response.incomplete_details.reason, 'max_output_tokens');
    } else {
      assert.match(terminal.response.error.message, /^fixture-provider-/);
    }
    const raw = fs.readFileSync(path.join(directory, name + '.json'), 'utf8');
    const compact = client(raw, 'application/json', completion ? 200 : 502)
      .responses.compact({ model: 'fixture', input: [] });
    if (completion) {
      const result = await compact;
      assert.equal(result.output[0].type, 'compaction');
    } else {
      await assert.rejects(compact, error => error.status === 502 && Boolean(error.error.message));
    }
    process.stdout.write(name + ' SSE event and unary status verified\n');
  }
  const artifacts = {
    'object-output': null,
    'summary-alias': 'compaction_summary',
    'duplicate-alias': null,
    'done-only': 'compaction',
    'numeric-id': 'compaction',
  };
  for (const [name, artifact] of Object.entries(artifacts)) {
    for (const carrier of name === 'done-only' ? ['sse'] : ['json', 'sse']) {
      const fixture = name + '-' + carrier;
      const sse = fs.readFileSync(path.join(directory, fixture + '.sse'), 'utf8');
      const stream = client(sse, 'text/event-stream', 200)
        .responses.stream({ model: 'fixture', input: 'fixture' });
      const events = [];
      stream.on('event', event => events.push(event));
      const final = await stream.finalResponse();
      const terminal = events.at(-1);
      assert.equal(events[0].type, 'response.created');
      assert.equal(typeof events[0].response.id, 'string');
      assert.equal(terminal.response.id, events[0].response.id);
      assert.equal(terminal.type, artifact ? 'response.completed' : 'response.failed');
      if (artifact) {
        assert.equal(final.output.length, 1);
        assert.equal(final.output[0].type, artifact);
      }
      const raw = fs.readFileSync(path.join(directory, fixture + '.json'), 'utf8');
      const unary = client(raw, 'application/json', artifact ? 200 : 502)
        .responses.compact({ model: 'fixture', input: [] });
      if (artifact) {
        assert.equal((await unary).output[0].type, artifact);
      } else {
        await assert.rejects(unary, error => error.status === 502);
      }
      process.stdout.write(fixture + ' SSE event and unary status verified\n');
    }
  }
}
main().catch(error => {
  process.stderr.write(String(error.stack) + '\n');
  process.exitCode = 1;
});
