import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { planQuickAdd } from "../../../src/solutionExplorer/commands/quickAddPlan.js";

function ok(input: string) {
  const plan = planQuickAdd(input);
  assert.equal(plan.ok, true, `expected '${input}' to be accepted`);
  return plan as Extract<typeof plan, { ok: true }>;
}

function error(input: string): string {
  const plan = planQuickAdd(input);
  assert.equal(plan.ok, false, `expected '${input}' to be rejected`);
  return (plan as Extract<typeof plan, { ok: false }>).error;
}

describe("planQuickAdd", () => {
  it("creates a class for a .cs file", () => {
    const plan = ok("OrderService.cs");
    assert.deepEqual(plan.folders, []);
    assert.deepEqual(plan.file, { fileName: "OrderService.cs", stem: "OrderService", extension: ".cs", kind: "class" });
  });

  it("adds .cs when the name has no extension", () => {
    assert.equal(ok("Order").file?.fileName, "Order.cs");
  });

  it("uses the interface template for IName", () => {
    assert.equal(ok("IOrderService").file?.kind, "interface");
    assert.equal(ok("Item.cs").file?.kind, "class");
  });

  it("creates the folders on the way, with either slash", () => {
    assert.deepEqual(ok("Services/Orders/OrderService.cs").folders, ["Services", "Orders"]);
    assert.deepEqual(ok("Services\\Orders\\OrderService.cs").folders, ["Services", "Orders"]);
  });

  it("creates only folders when the input ends with a slash", () => {
    const plan = ok("Models/Dto/");
    assert.deepEqual(plan.folders, ["Models", "Dto"]);
    assert.equal(plan.file, undefined);
  });

  it("uses the component template for .razor and enforces the uppercase rule", () => {
    assert.equal(ok("Pages/OrderList.razor").file?.kind, "razor");
    assert.match(error("orderList.razor"), /uppercase/);
  });

  it("creates any other extension as an empty file", () => {
    assert.equal(ok("appsettings.Local.json").file?.kind, "empty");
    assert.equal(ok("wwwroot/css/site.css").file?.extension, ".css");
  });

  it("accepts non-ASCII letters in type and component names", () => {
    assert.equal(ok("Überprüfung").file?.kind, "class");
    assert.equal(ok("IÄnderung").file?.kind, "interface");
    assert.equal(ok("Übersicht.razor").file?.kind, "razor");
    assert.match(error("übersicht.razor"), /uppercase/);
  });

  it("rejects names that are no C# type", () => {
    assert.match(error("Order-Service.cs"), /valid C# type name/);
    assert.match(error("1Order"), /valid C# type name/);
  });

  it("rejects absolute paths, '..', empty folders and bad characters", () => {
    assert.match(error("/etc/x.cs"), /relative/);
    assert.match(error("C:/x.cs"), /relative/);
    assert.match(error("../Other/x.cs"), /not allowed/);
    assert.match(error("Services//x.cs"), /empty folder/);
    assert.match(error("Ser?vices/x.cs"), /not allowed/);
    assert.match(error("   "), /Type a file name/);
  });
});
