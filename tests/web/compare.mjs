// Sends the same orders to the native engine and to the WebAssembly build, and
// requires the same replies: ids, trades, cancels and the book after each batch.
//
//   node tests/web/compare.mjs <native driver> <native orderbook> build/web

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [driver, cli, web] = process.argv.slice(2).map((path) => resolve(path));
const { BUY, SELL, Queues, createEngine } = await import(pathToFileURL(join(web, "engine.js")));

const EVENTS = 20_000;
const LEVELS = 1000;
const folder = mkdtempSync(join(tmpdir(), "orderbook-"));

try {
  for (const seed of [1, 7, 42]) {
    const engine = await createEngine();
    const queues = new Queues();
    const commands = ["reset 0 0 0"];
    const replies = [JSON.stringify(engine.reset(seed, EVENTS))];
    const csv = engine.csv();
    let trades = 0;
    let volume = 0;

    for (let i = 1; i <= EVENTS; i += 1) {
      const reply = engine.step();
      replies.push(JSON.stringify(reply));
      queues.apply(reply);
      trades += reply.trades.length;
      volume += reply.trades.reduce((sum, trade) => sum + trade[3], 0);
      const { op, id, side, price, quantity } = reply;
      if (op === "L") commands.push(`limit ${side} ${price} ${quantity}`);
      else if (op === "M") commands.push(`market ${side} ${quantity} 0`);
      else commands.push(`cancel ${id} 0 0`);

      if (i % 500 === 0) {
        const state = engine.state(LEVELS);
        // The native driver receives plain orders, so it has no session step.
        replies.push(JSON.stringify({ ...state, step: 0 }));
        commands.push(`state ${LEVELS} 0 0`);
        // The queues drawn by the page must add up to the engine's totals.
        assert.equal(queues.orders.size, state.orders);
        for (const [side, levels] of [[BUY, state.bids], [SELL, state.asks]]) {
          assert.equal(queues.sides[side].size, levels.length);
          for (const [price, total] of levels) {
            assert.equal(queues.at(side, price).reduce((sum, order) => sum + order.quantity, 0), total);
          }
        }
      }
    }

    const native = spawnSync(driver, { input: `${commands.join("\n")}\n`, encoding: "utf8", maxBuffer: 1 << 28 });
    assert.equal(native.status, 0, native.stderr);
    const expected = native.stdout.trim().split(/\r?\n/).map((line) => JSON.stringify(JSON.parse(line)));
    assert.equal(expected.length, replies.length);
    for (let i = 0; i < expected.length; i += 1) assert.equal(replies[i], expected[i], `reply ${i}`);

    // The command line tool replays the same session with its three books.
    const path = join(folder, `session_${seed}.csv`);
    writeFileSync(path, csv);
    const replay = spawnSync(cli, ["replay", path, "--impl", "all"], { encoding: "utf8" });
    assert.equal(replay.status, 0, replay.stderr);
    const value = (name) => Number(replay.stdout.match(new RegExp(`^${name} +(\\d+)`, "m"))[1]);
    assert.equal(value("trades"), trades);
    assert.equal(value("volume"), volume);
    assert.equal(value("resting"), queues.orders.size);

    console.log(`seed ${seed}: ${EVENTS} events, ${trades} trades, identical`);
  }
} finally {
  rmSync(folder, { recursive: true });
}
