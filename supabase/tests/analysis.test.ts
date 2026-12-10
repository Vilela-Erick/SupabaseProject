import assert from "node:assert/strict";
import test from "node:test";
import { parseAnalysis } from "../functions/analyze-interface/analysis.ts";
import { createHandler } from "../functions/analyze-interface/handler.ts";

const task = (ref: string, depends_on: string[] = []) => ({
  ref, depends_on, title: `Tarea ${ref}`, description: "Implementar la interfaz",
  required_skills: ["frontend"],
});
const plan = { title: "Demo", tasks: [task("final", ["a", "b"]), task("a"), task("b", ["a"])] };

test("validates acyclic graphs, forward references and diamonds without reordering the plan", () => {
  const diamond = { ...plan, tasks: [...plan.tasks, task("end", ["final", "b"])] };
  assert.deepEqual(parseAnalysis(diamond), diamond);
});

const invalid = [
  ["circular graph", [task("a", ["b"]), task("b", ["a"]), task("independent")], /circulares/],
  ["missing prerequisite", [task("a", ["b"])], /inexistente/],
  ["self dependency", [task("a", ["a"])], /Autorreferencia/],
  ["duplicate prerequisites", [task("a"), task("b", ["a", "a"])], /duplicados/],
  ["duplicate references", [task("a"), task(" a ")], /duplicadas/],
  ["unknown skills", [{ ...task("a"), required_skills: ["other"] }], /Habilidades/],
  ["duplicate skills", [{ ...task("a"), required_skills: ["frontend", "frontend"] }], /duplicados/],
  ["missing skills", [{ ...task("a"), required_skills: [] }], /Habilidades/],
  ["blank description", [{ ...task("a"), description: "  " }], /texto válido/],
  ["empty plan", [], /sin tareas/],
] as const;
for (const [label, tasks, message] of invalid) {
  test(`rejects ${label}`, () => assert.throws(() => parseAnalysis({ title: "Demo", tasks }), message));
}

const config = { supabaseUrl: "https://example.test", anonKey: "public", serviceKey: "server", geminiKey: "gemini" };
const owner = "c2aac38d-dcff-4a6b-9dfd-cdffe8fb6852";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lXcAAAAASUVORK5CYII=",
  "base64",
);
function upload(data: Uint8Array = png, type = "image/png", token = "Bearer session") {
  const form = new FormData();
  form.set("image", new Blob([new Uint8Array(data)], { type }), "ui.png");
  return new Request("https://example.test/analyze-interface", {
    method: "POST", headers: { authorization: token }, body: form,
  });
}

const geminiResponse = (value: string, finishReason = "STOP") => Response.json({
  candidates: [{ finishReason, content: { parts: [{ text: value }] } }],
});

function stub(upstream: Response, authStatus = 200) {
  const requests: { url: string; init?: RequestInit }[] = [];
  const board = { project: { id: "demo" }, tasks: [] };
  const handler = createHandler(config, async (input, init) => {
    const url = String(input);
    requests.push({ url, init });
    if (url.endsWith("/auth/v1/user")) {
      return Response.json({ id: owner, role: "authenticated" }, { status: authStatus });
    }
    if (url.includes("generativelanguage.googleapis.com")) return upstream;
    assert.equal(url, `${config.supabaseUrl}/rest/v1/rpc/create_interface_plan`);
    return Response.json(board);
  });
  return { requests, board, handler };
}

test("POST returns 201 with the persisted Board and sends only the validated plan to the RPC", async () => {
  const { handler, requests, board } = stub(geminiResponse(JSON.stringify(plan)));
  const response = await handler(upload());
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), board);
  assert.equal(requests.length, 3);
  const modelRequest = JSON.parse(String(requests[1].init?.body));
  assert.equal(modelRequest.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(modelRequest.generationConfig.responseJsonSchema.required, ["title", "tasks"]);
  assert.equal(modelRequest.contents[0].parts[1].inlineData.data, png.toString("base64"));
  assert.deepEqual(JSON.parse(String(requests[2].init?.body)), { p_owner_id: owner, p_analysis: plan });
});

test("rejects unauthorized requests before calling Gemini", async () => {
  const { handler, requests } = stub(new Response(), 401);
  const response = await handler(upload());
  assert.equal(response.status, 401);
  assert.equal((await response.json()).code, "unauthenticated");
  assert.equal(requests.length, 1);
});

test("rejects spoofed MIME and files above 5 MiB before calling Gemini", async () => {
  const { handler, requests } = stub(new Response());
  for (const incoming of [upload(png, "image/jpeg"), upload(new Uint8Array(5 * 1024 * 1024 + 1))]) {
    const response = await handler(incoming);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "invalid_image");
  }
  assert.equal(requests.length, 2);
});

test("returns a distinct quota error and does not persist a project", async () => {
  const { handler, requests } = stub(new Response(null, { status: 429 }));
  const response = await handler(upload());
  assert.equal(response.status, 429);
  assert.equal((await response.json()).code, "gemini_quota");
  assert.equal(requests.length, 2);
});

test("retries transient Gemini unavailability once and does not persist if it continues", async () => {
  const { handler, requests } = stub(new Response(null, { status: 503 }));
  const response = await handler(upload());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "gemini_unavailable");
  assert.equal(requests.length, 3);
  assert.equal(requests[1].url, requests[2].url);
});

for (const [label, response] of [
  ["malformed JSON", geminiResponse("{")],
  ["truncated generation", geminiResponse(JSON.stringify(plan), "MAX_TOKENS")],
  ["missing dependency", geminiResponse(JSON.stringify({ ...plan, tasks: [task("a", ["b"])] }))],
] as const) {
  test(`returns analysis_failed with no persistence after ${label}`, async () => {
    const { handler, requests } = stub(response);
    const result = await handler(upload());
    assert.equal(result.status, 502);
    const error = await result.json();
    assert.equal(error.code, "analysis_failed");
    assert.equal(requests.length, 2);
  });
}
