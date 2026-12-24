// Paste this whole file into `execute`. Change only the next line.
const DAYS = 14;

// One request. Ranks sessions by recorded cost, and lists the big ones that have none.
const usd = (n) => `$${n.toFixed(2)}`;
let reply;
try {
  reply = await tools['traces-langfuse'].queryMetrics({
    view: 'observations',
    dimensions: [{ field: 'sessionId' }, { field: 'providedModelName' }],
    metrics: [
      { measure: 'count', aggregation: 'count' },
      { measure: 'totalCost', aggregation: 'sum' },
      { measure: 'totalTokens', aggregation: 'sum' }
    ],
    filters: [{ column: 'type', operator: '=', value: 'GENERATION', type: 'string' }],
    fromTimestamp: new Date(Date.now() - DAYS * 864e5).toISOString(),
    toTimestamp: new Date().toISOString(),
    orderBy: [{ field: 'sum_totalTokens', direction: 'desc' }],
    config: { row_limit: 1000 }
  });
} catch (error) {
  if (/unknown tool/i.test(error.message)) return 'The traces-langfuse tools are not connected here. Say so and stop.';
  throw error;
}

const sessions = {};
for (const row of reply.data.filter((r) => r.sessionId)) {
  // One session can be stored under two ids: 'ses_…' and 'owner/repo:ses_…'.
  const key = row.sessionId.match(/ses_\w+/)?.[0] ?? row.sessionId;
  const s = (sessions[key] ??= { id: row.sessionId, calls: 0, cost: 0, unpriced: 0, tokens: 0 });
  s.calls += Number(row.count_count);
  if (row.sum_totalCost > 0) s.cost += Number(row.sum_totalCost);
  else {
    s.unpriced += Number(row.count_count);
    s.tokens += Number(row.sum_totalTokens);
  }
}

const all = Object.values(sessions);
const line = (s) => {
  const missing = s.unpriced ? ` (${s.unpriced} with NO cost, ${Math.round(s.tokens / 1e6)}M tokens)` : '';
  return `  ${s.cost ? usd(s.cost) : 'no cost'}, ${s.calls} calls${missing}  ${s.id}`;
};
const byCost = all.filter((s) => s.cost).sort((a, b) => b.cost - a.cost);
const byTokens = all.filter((s) => s.unpriced).sort((a, b) => b.tokens - a.tokens);
return [
  `Last ${DAYS} days, ${all.length} sessions. Cost is a list-price estimate, not a subscription bill.`,
  'Highest recorded cost:',
  ...byCost.slice(0, 8).map(line),
  'Most tokens with no recorded cost (the list above cannot rank these; partly priced models are not counted):',
  ...byTokens.slice(0, 5).map(line),
  reply.data.length >= 1000 ? 'The query hit its row limit, so the smallest sessions are missing.' : ''
].join('\n');
