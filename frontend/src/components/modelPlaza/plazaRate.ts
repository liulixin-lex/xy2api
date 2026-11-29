/** 模型广场的倍率写法:数字紧跟乘号,如「0.65×」。筛选片、分组徽章和价格表共用。 */
export function formatRate(rate: number | null | undefined): string {
  return rate == null ? '—' : `${rate}×`
}
