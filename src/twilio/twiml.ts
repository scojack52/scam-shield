export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function document(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n${body}\n</Response>\n`;
}

function says(lines: string[]): string {
  return lines.filter(Boolean).map((line) => `  <Say>${escapeXml(line)}</Say>`).join("\n");
}

export function sayAndGather(lines: string[], action: string): string {
  return document(
    `${says(lines)}
  <Gather input="speech" action="${escapeXml(action)}" method="POST" speechTimeout="auto" timeout="5"/>
  <Say>I didn't hear anything. Goodbye.</Say>
  <Hangup/>`,
  );
}

export function sayAndHangup(lines: string[]): string {
  const spoken = says(lines.length ? lines : ["Goodbye."]);
  return document(`${spoken}\n  <Hangup/>`);
}

export function sayAndDial(lines: string[], number: string, callerId: string | null): string {
  const caller = callerId ? ` callerId="${escapeXml(callerId)}"` : "";
  return document(
    `${says(lines)}
  <Dial answerOnBridge="true" timeout="25"${caller}>
    <Number>${escapeXml(number)}</Number>
  </Dial>`,
  );
}

export function mediaStream(wsUrl: string, params: Record<string, string>): string {
  const parameters = Object.entries(params)
    .map(([name, value]) => `      <Parameter name="${escapeXml(name)}" value="${escapeXml(value)}"/>`)
    .join("\n");
  return document(
    `  <Connect>
    <Stream url="${escapeXml(wsUrl)}">
${parameters}
    </Stream>
  </Connect>`,
  );
}

export function missingForward(lines: string[]): string {
  return sayAndHangup([
    ...lines,
    "This call was accepted, but no forwarding number is configured, so it cannot be connected. Goodbye.",
  ]);
}
