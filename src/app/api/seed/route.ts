import { NextResponse } from "next/server";
import { generateSeedData } from "@/lib/seed-data";

const PROVIDER = process.env.MEMORY_PROVIDER ?? "mem0";

// ── Supermemory ──

const SM_API = "https://api.supermemory.ai/v3";

async function smFetch(path: string, apiKey: string, options: RequestInit = {}) {
  return fetch(`${SM_API}${path}`, {
    ...options,
    redirect: "follow",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...options.headers,
    },
  });
}

async function seedSupermemory() {
  const apiKey = process.env.SUPERMEMORY_API_KEY;
  if (!apiKey) throw new Error("SUPERMEMORY_API_KEY not set");

  // Delete existing
  let deleted = 0;
  try {
    const res = await smFetch("/documents/bulk", apiKey, {
      method: "DELETE",
      body: JSON.stringify({ containerTags: ["ryun-lite"] }),
    });
    if (res.ok) {
      const data = await res.json();
      deleted = data.deletedCount ?? 0;
    }
  } catch {
    // Container might be empty
  }

  // Seed
  const memories = generateSeedData();
  const results: { id: string; status: number }[] = [];
  const errors: { id: string; error: string }[] = [];

  for (const mem of memories) {
    try {
      const res = await smFetch("/memories", apiKey, {
        method: "POST",
        body: JSON.stringify({
          content: mem.content,
          metadata: mem.metadata,
          customId: mem.customId,
          containerTags: ["ryun-lite"],
        }),
      });

      if (!res.ok) {
        const body = await res.text();
        errors.push({ id: mem.customId, error: `${res.status}: ${body}` });
      } else {
        results.push({ id: mem.customId, status: res.status });
      }

      await new Promise((r) => setTimeout(r, 200));
    } catch (e) {
      errors.push({ id: mem.customId, error: String(e) });
    }
  }

  return { provider: "supermemory", deleted, total: memories.length, success: results.length, failed: errors.length, errors: errors.slice(0, 10) };
}

// ── mem0 ──

const MEM0_API = "https://api.mem0.ai/v1";

async function mem0Fetch(path: string, apiKey: string, options: RequestInit = {}) {
  return fetch(`${MEM0_API}${path}`, {
    ...options,
    headers: {
      Authorization: `Token ${apiKey}`,
      "Content-Type": "application/json",
      ...options.headers,
    },
  });
}

async function seedMem0() {
  const apiKey = process.env.MEM0_API_KEY;
  if (!apiKey) throw new Error("MEM0_API_KEY not set");

  // Delete existing memories for this user
  let deleted = 0;
  try {
    const res = await mem0Fetch("/memories/", apiKey, {
      method: "DELETE",
      body: JSON.stringify({ user_id: "ryun-lite-athlete" }),
    });
    if (res.ok) {
      const data = await res.json();
      deleted = data.deleted ?? 0;
    }
  } catch {
    // Might be empty
  }

  // Seed: add each memory as a message
  const memories = generateSeedData();
  const results: { id: string; status: number }[] = [];
  const errors: { id: string; error: string }[] = [];
  const startTime = Date.now();

  for (let i = 0; i < memories.length; i++) {
    const mem = memories[i];
    const memStart = Date.now();
    try {
      const res = await mem0Fetch("/memories/", apiKey, {
        method: "POST",
        body: JSON.stringify({
          messages: [{ role: "user", content: mem.content }],
          user_id: "ryun-lite-athlete",
          metadata: { customId: mem.customId, type: mem.metadata.type as string },
        }),
      });

      const memMs = Date.now() - memStart;
      if (!res.ok) {
        const body = await res.text();
        errors.push({ id: mem.customId, error: `${res.status}: ${body}` });
        console.log(`[mem0 seed] ${i + 1}/${memories.length} FAIL ${mem.customId} (${memMs}ms)`);
      } else {
        results.push({ id: mem.customId, status: res.status });
        console.log(`[mem0 seed] ${i + 1}/${memories.length} OK ${mem.customId} (${memMs}ms)`);
      }

      // Small delay to avoid rate limits
      await new Promise((r) => setTimeout(r, 100));
    } catch (e) {
      errors.push({ id: mem.customId, error: String(e) });
      console.log(`[mem0 seed] ${i + 1}/${memories.length} ERROR ${mem.customId}`);
    }
  }

  const totalSec = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`[mem0 seed] Done: ${results.length}/${memories.length} in ${totalSec}s`);

  return { provider: "mem0", deleted, total: memories.length, success: results.length, failed: errors.length, durationSec: Number(totalSec), errors: errors.slice(0, 10) };
}

// ── ZEP ──

const ZEP_API = "https://api.getzep.com/api/v2";

async function zepFetch(path: string, apiKey: string, options: RequestInit = {}) {
  return fetch(`${ZEP_API}${path}`, {
    ...options,
    headers: {
      "Api-Key": apiKey,
      "Content-Type": "application/json",
      ...options.headers,
    },
  });
}

async function seedZep() {
  const apiKey = process.env.ZEP_API_KEY;
  const userId = process.env.ZEP_USER_ID ?? "ryun-lite-athlete";
  if (!apiKey) throw new Error("ZEP_API_KEY not set");

  // Ensure user exists
  try {
    await zepFetch(`/users/${userId}`, apiKey, {
      method: "POST",
      body: JSON.stringify({ user_id: userId }),
    });
  } catch {
    // User might already exist
  }

  // Delete existing facts for user
  let deleted = 0;
  try {
    const factsRes = await zepFetch(`/users/${userId}/facts`, apiKey);
    if (factsRes.ok) {
      const factsData = await factsRes.json();
      const facts = factsData.facts ?? [];
      for (const fact of facts) {
        if (fact.uuid) {
          await zepFetch(`/users/${userId}/facts/${fact.uuid}`, apiKey, { method: "DELETE" });
          deleted++;
        }
      }
    }
  } catch {
    // Might be empty
  }

  // Seed: add each memory as a fact
  const memories = generateSeedData();
  const results: { id: string; status: number }[] = [];
  const errors: { id: string; error: string }[] = [];
  const startTime = Date.now();

  for (let i = 0; i < memories.length; i++) {
    const mem = memories[i];
    const memStart = Date.now();
    try {
      const res = await zepFetch(`/users/${userId}/facts`, apiKey, {
        method: "POST",
        body: JSON.stringify({
          fact: mem.content,
          metadata: { customId: mem.customId, type: mem.metadata.type as string },
        }),
      });

      const memMs = Date.now() - memStart;
      if (!res.ok) {
        const body = await res.text();
        errors.push({ id: mem.customId, error: `${res.status}: ${body}` });
        console.log(`[zep seed] ${i + 1}/${memories.length} FAIL ${mem.customId} (${memMs}ms)`);
      } else {
        results.push({ id: mem.customId, status: res.status });
        console.log(`[zep seed] ${i + 1}/${memories.length} OK ${mem.customId} (${memMs}ms)`);
      }

      // Small delay to avoid rate limits
      await new Promise((r) => setTimeout(r, 100));
    } catch (e) {
      errors.push({ id: mem.customId, error: String(e) });
      console.log(`[zep seed] ${i + 1}/${memories.length} ERROR ${mem.customId}`);
    }
  }

  const totalSec = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`[zep seed] Done: ${results.length}/${memories.length} in ${totalSec}s`);

  return { provider: "zep", deleted, total: memories.length, success: results.length, failed: errors.length, durationSec: Number(totalSec), errors: errors.slice(0, 10) };
}

// ── Route handler ──

export async function POST() {
  try {
    let result;
    if (PROVIDER === "supermemory") {
      result = await seedSupermemory();
    } else if (PROVIDER === "zep") {
      result = await seedZep();
    } else {
      result = await seedMem0();
    }

    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
