// recorded.json holds what netcoredbg really answered while it stood at the `STOP` line of the program in it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import type { DapAnswer, DapRequest } from "../../../src/debug/dapRequests.js";
import type { Variable } from "../../../src/debug/values/collectionView.js";
import { arrayLength } from "../../../src/debug/values/lengthExpression.js";
import { logText, ReadableValues, type VariablesArguments } from "../../../src/debug/values/readableValues.js";

const recorded = JSON.parse(readFileSync(path.join(__dirname, "recorded.json"), "utf8")) as Record<string, unknown>;
const { frameId, locals } = recorded as { frameId: number; locals: number };

/** Replays the recording, and notes what was asked. */
function setUp(): { values: ReadableValues; asked: string[] } {
  const asked: string[] = [];
  const request: DapRequest = async (command, args) => {
    const key = `${command} ${JSON.stringify(args)}`;
    asked.push(key);
    assert.ok(recorded[key], `not recorded: ${key}`);
    return recorded[key] as DapAnswer;
  };
  return { values: new ReadableValues(request), asked };
}

async function children(values: ReadableValues, args: VariablesArguments): Promise<Variable[]> {
  const answer = await values.answer("variables", args);
  assert.ok(answer?.success, answer?.message);
  return answer.body?.variables as Variable[];
}

async function local(values: ReadableValues, name: string): Promise<Variable> {
  const variable = (await children(values, { variablesReference: locals })).find((v) => v.name === name);
  assert.ok(variable, name);
  return variable;
}

/** A local as `value` and `name = value` lines of what it contains. */
async function shown(name: string): Promise<[string, string[]]> {
  const { values } = setUp();
  const { value, variablesReference } = await local(values, name);
  return [value, (await children(values, { variablesReference })).map((v) => `${v.name} = ${v.value}`)];
}

test("a list shows its count and items, without the unused places", async () => {
  assert.deepEqual(await shown("numbers"), ["Count = 3", ["[0] = 10", "[1] = 20", "[2] = 30", "Raw View = "]]);
  assert.deepEqual(await shown("empty"), ["Count = 0", ["Raw View = "]]);
});

test("a dictionary shows its keys, without removed entries", async () => {
  assert.deepEqual(await shown("ages"), ["Count = 3", ['["a\\"b"] = 1', '["c"] = 3', '["e"] = 5', "Raw View = "]]);
  assert.deepEqual(await shown("byColor"), ["Count = 1", ["[Green] = Count = 3", "Raw View = "]]);
  assert.deepEqual(await shown("byChar"), ["Count = 1", ["['c'] = true", "Raw View = "]]);
  assert.deepEqual(await shown("byPoint"), ["Count = 2", ['[{Point}] = "one"', '[{Point}] (1) = "two"', "Raw View = "]]);
});

test("sets, queues and stacks show their items in order", async () => {
  assert.deepEqual(await shown("set"), ["Count = 2", ['[0] = "x"', '[1] = "z"', "Raw View = "]]);
  assert.deepEqual(await shown("emptySet"), ["Count = 0", ["Raw View = "]]);
  assert.deepEqual(await shown("queue"), ["Count = 3", ["[0] = 2", "[1] = 3", "[2] = 4", "Raw View = "]]);
  assert.deepEqual(await shown("stack"), ["Count = 3", ["[0] = 3", "[1] = 2", "[2] = 1", "Raw View = "]]);
});

test("items can be added to the watch window by an expression", async () => {
  const { values } = setUp();
  const names = async (name: string): Promise<(string | undefined)[]> =>
    (await children(values, { variablesReference: (await local(values, name)).variablesReference })).map((v) => v.evaluateName);
  assert.deepEqual(await names("numbers"), ["numbers[0]", "numbers[1]", "numbers[2]", undefined]);
  assert.deepEqual((await names("ages")).slice(0, 2), ['ages["a\\"b"]', 'ages["c"]']);
  assert.deepEqual(await names("byColor"), ["byColor._entries[0].value", undefined]);
});

test("the raw view leads to what netcoredbg shows", async () => {
  const { values, asked } = setUp();
  const { variablesReference } = await local(values, "numbers");
  const raw = (await children(values, { variablesReference })).at(-1) as Variable;
  await assert.rejects(children(values, { variablesReference: raw.variablesReference }), /not recorded/);
  assert.equal(asked.at(-1), `variables {"variablesReference":${raw.variablesReference}}`);
});

test("large collections and arrays are read page by page", async () => {
  const { values } = setUp();
  const big = await local(values, "big");
  assert.deepEqual([big.value, big.indexedVariables, big.namedVariables], ["Count = 250", 250, 1]);
  const array = await local(values, "bigArray");
  assert.deepEqual([array.value, array.indexedVariables, array.namedVariables], ["{int[250]}", 250, undefined]);
  for (const { variablesReference } of [big, array]) {
    const page = await children(values, { variablesReference, filter: "indexed", start: 200, count: 50 });
    assert.deepEqual([page.length, page[0].name, page[0].value, page[49].name], [50, "[200]", "200", "[249]"]);
  }
  const named = await children(values, { variablesReference: big.variablesReference, filter: "named" });
  assert.deepEqual(named.map((v) => v.name), ["Raw View"]);
});

test("showing variables reads fields only: it evaluates nothing and stops before the properties", async () => {
  const { values, asked } = setUp();
  for (const variable of await children(values, { variablesReference: locals })) {
    if (variable.value.startsWith("Count = ") && !variable.indexedVariables) {
      await children(values, variable);
    }
  }
  assert.ok(asked.every((key) => key.startsWith("variables ")));
  const unlimited = asked.filter((key) => !key.includes('"count"'));
  assert.deepEqual([...new Set(unlimited)], [`variables {"variablesReference":${locals}}`]);
});

test("what is no known collection stays as netcoredbg shows it", async () => {
  const { values } = setUp();
  assert.equal((await local(values, "derived")).value, "{Derived}");
  assert.equal((await local(values, "holder")).value, "{Holder}");
  assert.equal((await local(values, "none")).value, "null");
  const other = new ReadableValues(async (command) =>
    command === "variables"
      ? { success: true, body: { variables: [{ name: "_other", value: "1", variablesReference: 0 }] } }
      : { success: true, body: { result: "{System.Collections.Generic.List<int>}", type: "System.Collections.Generic.List<int>", variablesReference: 3 } },
  );
  const { body } = await other.evaluate({ expression: "list" });
  assert.deepEqual([body?.result, body?.variablesReference], ["{System.Collections.Generic.List<int>}", 3]);
});

test("dates, times and Guids are readable", async () => {
  const { values } = setUp();
  const all = Object.fromEntries((await children(values, { variablesReference: locals })).map((v) => [v.name, v.value]));
  assert.equal(all.utc, "2024-02-03 04:05:06.789 UTC");
  assert.equal(all.local, "2024-12-31 23:59:59");
  assert.equal(all.maybe, "0001-01-01 00:00:00");
  assert.equal(all.last, "9999-12-31 23:59:59.9999999");
  assert.equal(all.date, "1969-12-31");
  assert.equal(all.time, "13:04:05.06");
  assert.equal(all.span, "1.02:03:04.005");
  assert.equal(all.negative, "-00:00:00.0000001");
  assert.equal(all.guid, "f1234567-89ab-cdef-0123-456789abcdef");
});

test("changing an item changes its field", async () => {
  const { values, asked } = setUp();
  const change = async (name: string, item: string, value: string): Promise<DapAnswer | undefined> => {
    const { variablesReference } = await local(values, name);
    await children(values, { variablesReference });
    return values.answer("setVariable", { variablesReference, name: item, value });
  };
  assert.equal((await change("numbers", "[1]", "21"))?.body?.value, "21");
  assert.match(asked.at(-1) ?? "", /^setVariable .*"name":"\[1\]"/);
  assert.equal((await change("ages", '["c"]', "33"))?.body?.value, "33");
  assert.match(asked.at(-1) ?? "", /"name":"value"/);
  assert.equal((await change("stack", "[0]", "9"))?.body?.value, "9");
  assert.match(asked.at(-1) ?? "", /"name":"\[2\]"/);
  assert.equal((await change("set", "[0]", '"q"'))?.message, "[0] cannot be changed.");
  assert.equal((await change("numbers", "Raw View", "1"))?.message, "Raw View cannot be changed.");
});

const evaluated = async (expression: string, context = "watch"): Promise<unknown> => {
  const { success, body, message } = await setUp().values.evaluate({ expression, frameId, context });
  return success ? body?.result : message;
};

test(".Length of strings and arrays, also in the middle of an expression", async () => {
  assert.equal(await evaluated("words.Length"), "2");
  assert.equal(await evaluated("words[words.Length - 1].Length"), "5");
  assert.equal(await evaluated("holder.Name.Length"), "3");
  assert.equal(await evaluated("grid.Length"), "6");
  assert.equal(await evaluated("jagged.Length"), "2");
  assert.equal(await evaluated("zero.Length"), "3");
  assert.equal(await evaluated("words.Length - 1"), "1");
  assert.equal(await evaluated("words.Length == 2 && holder.Name.Length > 2"), "true");
  assert.equal(await evaluated('holder.Name == ".Length"'), "false");
  assert.equal(await evaluated("holder.Length"), "42");
});

test(".Length that is none keeps netcoredbg's answer, and never runs a method twice", async () => {
  assert.equal(await evaluated("noName.Length"), "error: 'noName' is null");
  assert.equal(await evaluated("nope.Length"), "error: The name 'nope.Length' does not exist in the current context");
  assert.equal(await evaluated("numbers.Length"), "error: The name 'numbers.Length' does not exist in the current context");
  const { values, asked } = setUp();
  assert.equal((await values.evaluate({ expression: "holder.Prop.ToString().Length", frameId, context: "watch" })).success, false);
  assert.equal(asked.length, 1);
});

test("hovering evaluates names only", async () => {
  assert.equal(await evaluated("numbers", "hover"), "Count = 3");
  assert.equal(await evaluated("words.Length", "hover"), "2");
  assert.equal(await evaluated("words[1]", "hover"), '"three"');
  const { values, asked } = setUp();
  for (const expression of ["numbers.Clear()", "a = 1", "i++", "a[b()]", "10", "true", "new X"]) {
    assert.equal((await values.evaluate({ expression, frameId, context: "hover" })).success, false, expression);
  }
  assert.deepEqual(asked, []);
});

test("the length of an array is read from netcoredbg's text", () => {
  assert.equal(arrayLength("{string[0]}"), 0);
  assert.equal(arrayLength("{int[2][]}"), 2);
  assert.equal(arrayLength("{System.Collections.Generic.Dictionary<string, int>.Entry[3]}"), 3);
  assert.equal(arrayLength("{int[2, 3]}"), 6);
  assert.equal(arrayLength("{Person}"), undefined);
});

test("log messages show strings without quotes", () => {
  assert.equal(logText({ type: "string", result: '"a\\"b\\n"' }), 'a"b\n');
  assert.equal(logText({ type: "string", result: "null" }), "null");
  assert.equal(logText({ type: "int", result: "5" }), "5");
});
