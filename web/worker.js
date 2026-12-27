import createOrderbook from "./orderbook.mjs";

// Runs the command line benchmark and sends back the three measurements.
self.onmessage = async ({ data }) => {
  const lines = [];
  try {
    const module = await createOrderbook({
      print: (line) => lines.push(line),
      printErr: (line) => lines.push(line),
    });
    const code = module.callMain([
      "bench", "--events", String(data.events), "--seed", "42", "--runs", "3", "--impl", "all",
    ]);
    if (code !== 0) throw new Error(lines.join("\n"));
    const results = [];
    for (const line of lines) {
      const match = line.match(/^(map|array|pool) +([\d.]+) ns\/event/);
      if (match) results.push({ name: match[1], ns: Number(match[2]) });
    }
    self.postMessage({ results });
  } catch (error) {
    self.postMessage({ error: error?.message || String(error) });
  }
};
