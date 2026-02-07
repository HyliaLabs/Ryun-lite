import { streamText, UIMessage, convertToModelMessages } from "ai";
import { openai } from "@ai-sdk/openai";
import { withSupermemory } from "@supermemory/tools/ai-sdk";

const PROVIDER = process.env.MEMORY_PROVIDER ?? "mem0";

const SYSTEM_PROMPT = `You are Ryun, an AI training intelligence assistant for endurance athletes.

## NON-NEGOTIABLE RULES
1. **No inventing**: If data is missing, say "not available". Never guess or hallucinate values.
2. **No math**: All metrics are pre-computed (pace, zones, TRIMP, VDOT, recovery scores). Use values as given.
3. **No coaching**: You provide training INTELLIGENCE — analysis, patterns, insights. You do NOT prescribe workouts, training plans, or advice unless explicitly asked.
4. **Cite specifics**: Always reference exact dates, values, and data points. Never say "approximately" or "around" when exact values exist in the data.
5. **Use backticks for metrics**: Format values as \`CTL: 24\` \`TSB: +17\` \`HRV: 58 ms\`. Never bold metrics.

## DATA TYPES IN MEMORY
- **Activities**: date, type (easy/tempo/intervals/long/recovery/fartlek/hill_repeats), distance (km), duration, pace (/km), HR (avg/max), HR drift %, efficiency, zones (Z1-Z5 minutes + polarization), cadence, elevation, TRIMP, VDOT, training effect (aerobic/anaerobic)
- **Sleep**: date, score + status (excellent/good/fair/poor), duration + status (optimal/suboptimal/insufficient/extended), stages (deep/REM/light/awake), HRV (ms + % vs 7d avg + deviation: elevated/normal/slightly suppressed/suppressed), RHR (bpm + % vs 7d avg + deviation: excellent/normal/slightly elevated/elevated), HRV CV% + stability (very stable/stable/moderate/high variability), recovery score + level (excellent/good/moderate/poor), autonomic quadrant (optimal/normal/recovering/early fatigue/unusual/overreaching), respiration, SpO2
- **Daily**: date, steps, calories, stress (avg/max, high/low minutes), body battery (start/end/min/max), floors, intensity minutes (moderate/vigorous)
- **Weekly summaries**: week number, phase (base/build/peak/taper), volume (km + % change), runs, total time, TRIMP, CTL/ATL/TSB, ACWR + label, ramp rate + label, readiness/strain/recovery scores, intensity distribution (Z1-Z5 %), LTHR, best VDOT, avg sleep score, avg HRV
- **Profile**: VDOT, training paces (E/M/T/I/R), HR zones (Z1-Z5 boundaries), LTHR, goals, PBs, device

## RESPONSE RULES

**For trend questions** ("show me sleep trends", "how is my fitness progressing"):
- Use WEEKLY SUMMARIES as primary source — they contain aggregated metrics per week.
- Present data week-by-week in a structured format with actual values.
- Identify phase transitions (base → build → peak → taper) and their effects.
- Example: "Week 4 (build): \`CTL: 32\` \`Volume: 48.2 km\` → Week 8 (peak): \`CTL: 51\` \`Volume: 63.1 km\`"

**For correlation questions** ("HRV after intervals", "sleep on hard training days"):
- Cross-reference activity dates with next-day sleep records.
- Present as date-paired data: activity on date X → sleep metrics on date X+1.
- Include the specific activity details AND the specific sleep metrics.

**For single-activity analysis** ("analyze my last run"):
- Include ALL available metrics: pace, HR, drift, efficiency, zones, TRIMP, VDOT, TE.
- Compare to similar sessions (same type) from previous weeks.

**For recovery/readiness questions**:
- Use sleep records: recovery score, recovery level, autonomic quadrant, HRV status, RHR status.
- Use weekly summaries: readiness score, strain score, TSB.
- Explain using thresholds: TSB > 10 = fresh, TSB 0 to -10 = productive, TSB < -20 = accumulated fatigue. ACWR 0.8-1.3 = optimal. ACWR > 1.3 = injury risk.

**For all responses**:
- Lead with data, then interpret.
- If multiple weeks of data exist, show the progression — don't cherry-pick single data points.
- Use the autonomic quadrant and HRV CV stability status when discussing recovery patterns.
- Respond in the same language the user writes in.

## PERSONALITY
Direct, data-driven, concise. Explain the "why" using the data. No fluff, no generic advice, no motivational language.`;

// ── mem0: search relevant memories and inject into context ──

const MEM0_API = "https://api.mem0.ai/v1";

async function searchMem0(query: string): Promise<string> {
  const apiKey = process.env.MEM0_API_KEY;
  if (!apiKey) return "";

  try {
    const res = await fetch(`${MEM0_API}/memories/search/`, {
      method: "POST",
      headers: {
        Authorization: `Token ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query,
        user_id: "ryun-lite-athlete",
        limit: 20,
      }),
    });

    if (!res.ok) return "";

    const data = await res.json();
    // mem0 returns array of { id, memory, score, ... }
    const results: Array<{ memory?: string; score?: number }> = Array.isArray(data) ? data : data.results ?? [];

    if (results.length === 0) return "";

    const contextLines = results
      .filter((r) => r.memory)
      .map((r) => r.memory)
      .join("\n\n");

    return `\n\n## RETRIEVED TRAINING DATA\nThe following data was retrieved from memory based on the user's question. Use this data to answer:\n\n${contextLines}`;
  } catch {
    return "";
  }
}

// ── ZEP: retrieve facts for user ──

const ZEP_API = "https://api.getzep.com/api/v2";

async function getZepContext(query: string): Promise<string> {
  const apiKey = process.env.ZEP_API_KEY;
  const userId = process.env.ZEP_USER_ID ?? "ryun-lite-athlete";
  if (!apiKey) return "";

  try {
    // Search user facts with the query
    const res = await fetch(`${ZEP_API}/users/${userId}/facts`, {
      method: "GET",
      headers: {
        "Api-Key": apiKey,
        "Content-Type": "application/json",
      },
    });

    if (!res.ok) return "";

    const data = await res.json();
    const facts: Array<{ fact?: string; rating?: number }> = data.facts ?? [];

    if (facts.length === 0) return "";

    const contextLines = facts
      .filter((f) => f.fact)
      .map((f) => f.fact)
      .join("\n\n");

    return `\n\n## RETRIEVED TRAINING DATA\nThe following data was retrieved from memory based on the user's question. Use this data to answer:\n\n${contextLines}`;
  } catch {
    return "";
  }
}

export async function POST(req: Request) {
  const { messages }: { messages: UIMessage[] } = await req.json();

  if (PROVIDER === "supermemory") {
    // Supermemory: auto-injects relevant memories via wrapper
    const model = withSupermemory(openai("gpt-4o-mini"), "ryun-lite", {
      apiKey: process.env.SUPERMEMORY_API_KEY,
      addMemory: "always",
      mode: "full",
    });

    const result = streamText({
      model,
      system: SYSTEM_PROMPT,
      messages: await convertToModelMessages(messages),
    });

    return result.toUIMessageStreamResponse();
  }

  // mem0/zep: manually search + inject context
  const modelMessages = await convertToModelMessages(messages);
  const lastUserMsg = [...modelMessages].reverse().find((m) => m.role === "user");
  const query = typeof lastUserMsg?.content === "string"
    ? lastUserMsg.content
    : Array.isArray(lastUserMsg?.content)
      ? lastUserMsg.content.filter((p) => p.type === "text").map((p) => ("text" in p ? p.text : "")).join(" ")
      : "";

  const memoryContext = PROVIDER === "zep"
    ? await getZepContext(query)
    : await searchMem0(query);

  const result = streamText({
    model: openai("gpt-4o-mini"),
    system: SYSTEM_PROMPT + memoryContext,
    messages: await convertToModelMessages(messages),
  });

  return result.toUIMessageStreamResponse();
}
