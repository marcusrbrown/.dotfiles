// Paste this whole file into `execute`. Change only the next two lines.
const SESSION = 'current'; // 'current' | 'ses_…' | a Langfuse session id such as 'owner/repo:pr-12'
const DAYS = 14; // look-back window, at most 14

// Read-only. Message content is read only around flagged calls, and only sizes and tool names come out.
const MAX_REQUESTS = 80, MAX_OPENED = 4, JUMP = 20000, MAX_ROWS = 12;
const WINDOW = Math.min(DAYS, 14) * 864e5, now = Date.now();
let requests = 0, bytes = 0;

// One request at a time: parallel calls get HTTP 429. `spare` keeps budget back for later steps.
async function ask(name, args, spare = 0) {
  for (let tries = 1; requests < MAX_REQUESTS - spare; tries++) {
    requests++;
    try {
      const reply = await tools['traces-langfuse'][name](args);
      bytes += JSON.stringify(reply).length;
      return reply;
    } catch (error) {
      if (tries > 4 || !/429|concurr/i.test(error.message)) throw error;
    }
  }
}

async function pages(type, fields, filter, spare) {
  const rows = [];
  const range = { fromStartTime: new Date(now - WINDOW).toISOString(), toStartTime: new Date(now).toISOString() };
  let cursor;
  do {
    const reply = await ask('listObservations', { ...range, type, filter, fields, limit: 100, ...(cursor && { cursor }) }, spare);
    if (!reply) return { rows, cut: true };
    rows.push(...reply.data);
    cursor = reply.meta?.cursor;
  } while (cursor);
  return { rows, cut: false };
}

const where = (key, value) => [{ column: 'metadata', key: `attributes.${key}`, operator: '=', value, type: 'stringObject' }];
const when = (ms) => new Date(ms).toISOString().slice(5, 16).replace('T', ' ');
const k = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : `${Math.round(n)}`);
const usd = (n) => (n == null ? 'no cost' : `$${n.toFixed(2)}`);
const mins = (ms) => Math.round(ms / 60000);
const sum = (list, f) => list.reduce((total, x) => total + (f(x) ?? 0), 0);
const tally = (list, key, value = () => 1) => list.reduce((m, x) => ((m[key(x)] = (m[key(x)] ?? 0) + value(x)), m), {});
const top = (totals, n, f) =>
  Object.entries(totals).sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, v]) => `${name} ${f(v)}`).join(', ');
const times = (n) => `x${n}`;

function toCall(row) {
  const attr = (key) => row.metadata?.[`attributes.${key}`];
  const usage = row.usageDetails ?? {};
  const read = usage.input_cached_tokens ?? 0;
  return {
    id: row.id,
    start: Date.parse(row.startTime),
    end: Date.parse(row.endTime ?? row.startTime),
    turn: row.parentObservationId,
    agent: attr('gen_ai.agent.name'),
    chat: attr('gen_ai.conversation.id'),
    kind: attr('fro_bot.request.kind'),
    attempt: attr('fro_bot.request.attempt') ?? 1,
    trimmed: attr('fro_bot.content.truncated') != null,
    tools: `${attr('fro_bot.tool_definitions.count')}/${attr('fro_bot.tool_definitions.chars')}`,
    model: row.providedModelName,
    input: (usage.input ?? 0) + read + (usage.input_cache_creation ?? 0),
    read,
    output: (usage.output ?? 0) + (usage.output_reasoning_tokens ?? 0),
    cost: row.totalCost > 0 ? row.totalCost : null // 0 means "not priced", not "free"
  };
}

// Compare each call with the one before it in the same conversation.
function analyse(calls, spans) {
  const chatOf = Object.fromEntries(calls.map((c) => [c.turn, c.chat]));
  const previous = {}, unused = {};
  for (const c of calls) {
    const mine = spans.filter((s) => chatOf[s.turn] === c.chat);
    // A call's duration includes the tools it asked for. Merge their spans to split that time out.
    const inside = mine.filter((s) => s.start >= c.start && s.start <= c.end).sort((a, b) => a.start - b.start);
    let until = c.start;
    c.toolMs = 0;
    for (const s of inside) {
      c.toolMs += Math.max(0, Math.min(s.end, c.end) - Math.max(s.start, until));
      until = Math.max(until, s.end);
    }
    c.longest = [...inside].sort((a, b) => b.end - b.start - (a.end - a.start))[0];
    c.replied = inside[0]?.start ?? c.end;
    if (c.kind !== 'primary' || !c.input) {
      unused[c.chat] = (unused[c.chat] ?? 0) + 1; // interrupted and compaction calls are still traced
      continue;
    }
    const before = previous[c.chat];
    c.between = unused[c.chat] ?? 0;
    previous[c.chat] = c;
    unused[c.chat] = 0;
    if (!before) continue;
    c.before = before;
    c.grew = c.input - before.input - before.output;
    c.ran = tally(mine.filter((s) => s.start >= before.start && s.start < c.start), (s) => s.name);
    c.miss = before.input > 5000 && c.read < 0.9 * before.input;
    if (!c.miss) continue;
    const pause = c.start - before.replied, why = [];
    if (before.model !== c.model) why.push('the model changed');
    if (before.tools !== c.tools) why.push('the tool list changed');
    if (c.input < before.input - 2000) why.push('history got shorter (rewritten or compacted)');
    // Assumed cache lifetimes: 5 minutes for Claude, 30 for other models.
    const lifetime = (/claude/.test(c.model) ? 5 : 30) * 60000;
    if (pause > lifetime) why.push(`a ${mins(pause)} min pause (likely cache expiry)`);
    c.why = why.length ? `probably ${why.join(' + ')}` : 'no cause visible in metadata';
  }
}

// Read two neighbouring calls and say what changed, by size and tool name only. Never return text.
async function open(c) {
  const names = {}, sides = [];
  for (const call of [c.before, c]) {
    const at = { fromStartTime: new Date(call.start).toISOString(), toStartTime: new Date(call.start + 1000).toISOString() };
    const reply = await ask('getObservation', { observationId: call.id, ...at, fields: ['input'] });
    const raw = (reply?.data ?? reply)?.input;
    if (!raw) return { unread: 'no stored content' };
    const input = typeof raw === 'string' ? JSON.parse(raw) : raw;
    sides.push((input.messages ?? input).map((m) => {
      for (const part of m.parts ?? []) if (part.type === 'tool_call') names[part.id] = part.name;
      const key = JSON.stringify([m.role, m.parts ?? m.content]);
      const result = m.parts?.find((part) => part.type === 'tool_call_response');
      const injected = m.role === 'user' && /^\s*Instructions from:/.test(m.parts?.[0]?.content ?? '');
      const label = result ? (names[result.id] ?? 'tool result') : injected ? 'instruction file' : `${m.role} message`;
      return { key, role: m.role, size: key.length, label };
    }));
  }
  let [old, current] = sides;
  // Big calls lose their oldest messages from the trace, but keep the system prompt. Skip what the
  // newer call lost, so it does not look removed.
  if (c.trimmed) {
    const first = current.find((m) => m.role !== 'system');
    const start = old.findIndex((m) => m.key === first?.key);
    if (start < 0) return { unread: 'too much older history is missing to line the two calls up' };
    old = old.filter((m, i) => i >= start || current.some((n) => n.key === m.key));
  }
  const without = (list, other) => {
    const left = tally(other, (m) => m.key);
    return list.filter((m) => !(left[m.key]-- > 0));
  };
  const added = without(current, old), removed = without(old, current);
  const replies = (list) => list.filter((m) => m.role === 'assistant').length;
  return {
    size: sum(added, (m) => m.size),
    added: tally(added, (m) => m.label, (m) => m.size),
    gone: removed.length && `${top(tally(removed, (m) => m.role), 4, times)} (${k(sum(removed, (m) => m.size))} chars)`,
    // Each call adds one assistant message, so extras came from calls these records do not have.
    // Rewritten history also looks like extras, so claim nothing when old replies went away.
    untraced: replies(removed) ? 0 : Math.max(0, replies(added) - 1 - c.between)
  };
}

async function report() {
  const id = SESSION === 'current' ? sessionID : SESSION;
  const root = id.match(/ses_\w+/)?.[0]; // covers subagents, and records stored under either form of the id
  const fields = ['id', 'startTime', 'endTime', 'parentObservationId', 'providedModelName', 'usageDetails', 'totalCost', 'metadata'];
  const spare = MAX_OPENED * 2 + 20; // model calls first, but leave room for tool records
  let filter = root ? where('fro_bot.root_session.id', root) : [{ column: 'sessionId', operator: '=', value: id, type: 'string' }];
  let found = await pages('GENERATION', fields, filter, spare);
  // A subagent asking about itself has no records as a root.
  if (root && !found.rows.length) found = await pages('GENERATION', fields, (filter = where('gen_ai.conversation.id', root)), spare);
  if (!found.rows.length)
    return `No model calls for ${id} in the last ${WINDOW / 864e5} days. New calls can take a few minutes to arrive; 'current' is this agent's own session, not its parent's.`;
  const toolRows = await pages('TOOL', ['name', 'startTime', 'endTime', 'parentObservationId'], filter, MAX_OPENED * 2);
  const calls = found.rows.map(toCall).sort((a, b) => a.start - b.start);
  const spans = toolRows.rows.map((r) => ({
    name: r.name,
    turn: r.parentObservationId,
    start: Date.parse(r.startTime),
    end: Date.parse(r.endTime ?? r.startTime)
  }));
  analyse(calls, spans);

  const misses = calls.filter((c) => c.miss).sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0) || b.before.input - a.before.input);
  const jumps = calls.filter((c) => c.grew > JUMP).sort((a, b) => b.grew - a.grew);
  const opened = [...new Set([...misses.slice(0, 2), ...jumps, ...misses])].slice(0, MAX_OPENED);
  for (const c of opened) {
    // A failed read must not lose the report, and its error text could quote message content.
    c.detail = await open(c).catch(() => ({ unread: 'the content could not be read' }));
    // Missing calls make the neighbour the wrong one to compare with, so claim no cause.
    if (c.detail?.untraced && c.miss) c.why = 'cause unknown, because calls before it are not in these records';
  }

  const priced = calls.filter((c) => c.cost != null), unpriced = calls.filter((c) => c.cost == null);
  const total = priced.length ? sum(priced, (c) => c.cost) : null;
  const sizes = calls.filter((c) => c.kind === 'primary' && c.input).map((c) => c.input).sort((a, b) => a - b);
  const median = sizes[Math.floor(sizes.length / 2)] ?? 0;
  const compared = opened.filter((c) => c.detail && !c.detail.unread);
  const grown = compared.filter((c) => c.grew > JUMP);
  const items = grown.flatMap((c) => Object.entries(c.detail.added));
  const holes = opened.filter((c) => c.detail?.untraced);
  const waits = calls.filter((c) => c.toolMs > 5 * 60000).sort((a, b) => b.toolMs - a.toolMs);
  const retries = calls.filter((c) => c.attempt > 1), compactions = calls.filter((c) => c.kind === 'compaction');
  const toolMs = sum(calls, (c) => c.toolMs), modelMs = sum(calls, (c) => c.end - c.start) - toolMs;
  const toolTime = tally(spans, (s) => s.name, (s) => s.end - s.start);
  const slow = Object.fromEntries(Object.entries(toolTime).filter(([, ms]) => ms >= 60000));
  const byTool = top(slow, 3, (ms) => `${mins(ms)} min`);
  const chats = new Set(calls.map((c) => c.chat)).size;

  const out = [
    `${id}: ${calls.length} model calls, ${chats} agent conversation(s), ${when(calls[0].start)} to ${when(calls.at(-1).start)} UTC.`,
    total == null ? 'Cost: NONE recorded.' : `Cost: ${usd(total)} list-price estimate for ${priced.length} priced calls.`
  ];
  if (unpriced.length) out.push(`${unpriced.length} calls have NO cost (${top(tally(unpriced, (c) => c.model), 4, times)}); money figures leave them out.`);
  if (found.cut) out.push(`INCOMPLETE: request ceiling reached, so only the newest ${calls.length} model calls are counted. Totals are too low.`);
  if (toolRows.cut) out.push('INCOMPLETE: not all tool records were fetched, so tool time totals are left out and some waits may be missing.');
  if (new Set(priced.map((c) => c.agent)).size > 1)
    out.push(`Cost by agent: ${top(tally(priced, (c) => c.agent, (c) => c.cost), 4, usd)}.`);

  out.push('', 'WHAT STANDS OUT');
  const missCost = misses.some((c) => c.cost != null)
    ? `; those calls cost ${usd(sum(misses, (c) => c.cost))} of ${usd(total)} (their whole cost, not only the extra)`
    : '';
  out.push(misses.length ? `- ${misses.length} cache misses${missCost}. Probable causes are below.` : '- No cache misses.');
  const reread = Math.round((100 * sum(calls, (c) => c.read)) / sum(calls, (c) => c.input));
  if (median > 100000) out.push(`- Size: half of the calls sent ${k(median)} tokens or more; ${reread}% of input was cache re-reads. Compact, restart or split the work much earlier.`);
  if (jumps.length) {
    const fresh = top(tally(items, (i) => i[0], (i) => i[1]), 3, (n) => `${k(n)} chars`);
    out.push(`- Growth: ${jumps.length} calls grew by over ${k(JUMP)} tokens. New in the ${grown.length} compared: ${fresh || 'nothing'}.`);
  }
  if (items.some(([label]) => label === 'instruction file'))
    out.push('- Instruction files (AGENTS.md and the like) were added mid-run: keep that agent out of folders that carry them, or trim them.');
  if (holes.length)
    out.push(`- HOLES: ${holes.map((c) => `about ${c.detail.untraced} call(s) before ${when(c.start)}`).join('; ')} are not in these records (never traced, or filed under another session). Totals are too low.`);
  const asked = byTool.includes('question') ? ' "question" is a wait for a person.' : '';
  if (!toolRows.cut)
    out.push(`- Time in calls, added up: ${mins(modelMs)} min model, ${mins(toolMs)} min tools${byTool ? ` (${byTool})` : ''}.${asked}`);
  if (retries.length) out.push(`- Retried calls: ${retries.length}.`);
  if (compactions.length) out.push(`- Compaction calls: ${compactions.length}.`);

  // A few of each kind first, so a long list of misses does not push out the rest.
  const first = [...opened, ...misses.slice(0, 5), ...waits.slice(0, 3), ...retries.slice(0, 2)];
  const flagged = [...new Set([...first, ...misses, ...waits, ...retries, ...jumps])];
  const rows = flagged.slice(0, MAX_ROWS).sort((a, b) => a.start - b.start);
  if (rows.length) out.push('', `FLAGGED CALLS (${rows.length} of ${flagged.length})`);
  for (const c of rows) {
    const notes = [];
    if (c.miss) notes.push(`CACHE MISS, read ${k(c.read)} of ${k(c.before.input)}: ${c.why}`);
    const noTool = toolRows.cut ? '(tool records not fetched)' : 'no tool call';
    if (c.grew > JUMP) notes.push(`grew ${k(c.grew)} tokens after ${top(c.ran, 3, times) || noTool}`);
    if (c.toolMs > 5 * 60000) notes.push(`then ${mins(c.toolMs)} min in ${c.longest.name}`);
    if (c.attempt > 1) notes.push(`attempt ${c.attempt}`);
    const size = c.input ? `${k(c.input)} in, ${usd(c.cost)}` : 'no usage recorded';
    out.push(`${when(c.start)} ${c.agent}, ${size}: ${notes.join('; ')}`);
    if (!c.detail) continue;
    if (c.detail.unread) {
      out.push(`    could not compare with the call before: ${c.detail.unread}`);
      continue;
    }
    out.push(`    new: ${top(c.detail.added, 3, k) || 'nothing'} (chars)${c.detail.gone ? ` | gone: ${c.detail.gone}` : ''}`);
    // Roughly 4 characters make a token. Far fewer new characters than that means something is not traced.
    if (c.grew > JUMP && c.detail.size / 4 < c.grew / 2) out.push('    the traced messages are too small to explain this growth');
  }

  const trimmed = calls.filter((c) => c.trimmed).length;
  out.push('', 'LIMITS');
  out.push('- Causes are probable, not proven. Costs are list-price estimates, not what a subscription bills.');
  out.push("- A call's duration includes its tool time; the split above comes from tool spans.");
  if (trimmed) out.push(`- ${trimmed} calls were over the size limit: their oldest messages are not in the trace.`);
  out.push(`- Only ${compared.length} flagged points were compared message by message, so a hole elsewhere would not show.`);
  if (now - calls[0].start > WINDOW - 864e5) out.push('- The session may have started before the look-back window.');
  return out.join('\n');
}

try {
  return `${await report()}\n(${requests} requests, ${(bytes / 1e6).toFixed(1)} MB read)`;
} catch (error) {
  if (/unknown tool/i.test(error.message)) return 'The traces-langfuse tools are not connected here. Say so and stop.';
  throw error;
}
