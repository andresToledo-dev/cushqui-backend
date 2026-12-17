import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { getSharedTestApp, getAccessToken, closeSharedTestApp, createInvitation } from "./shared-test.module";

/** Own user: its totals are exact even with other suites changing the seed accounts in parallel. */
describe("Statistics overview (e2e)", () => {
  let app: INestApplication;
  let token: string;
  let a: string;
  let b: string;
  let closed: string;
  let loans: any;
  let food: any;
  let salary: any;

  const NOVEMBER = { from: "2026-11-01T00:00:00.000Z", to: "2026-11-30T23:59:59.999Z", groupBy: "day" };
  const OCTOBER = { compareFrom: "2026-10-01T00:00:00.000Z", compareTo: "2026-10-31T23:59:59.999Z" };

  const call = async (method: "get" | "post" | "patch" | "delete", path: string, body: object | undefined, status: number) =>
    (await request(app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`).send(body).expect(status)).body;
  const overview = async (query: object, status = 200) =>
    (await request(app.getHttpServer()).get("/api/v1/statistics/overview").query(query).set("Authorization", `Bearer ${token}`).expect(status)).body;

  const open = async (name: string, balance: number, currency = "EUR") =>
    (await call("post", "/accounts", { name, type: "BANK", currency, balance, openingDate: "2026-09-10T10:00:00Z" }, 201)).id;
  const transact = async (accountId: string, type: string, amount: number, transactionDate: string, category: object = {}, currency = "EUR") =>
    (await call("post", "/transactions", { accountId, type, amount, currency, transactionDate, ...category }, 201)).id;

  const expectBalanced = (s: any) =>
    expect(s.openingBalance + s.income - s.expenses + s.transfersIn - s.transfersOut + s.adjustments + s.openings).toBeCloseTo(s.closingBalance, 6);

  beforeAll(async () => {
    app = await getSharedTestApp();
    const { code } = await createInvitation();
    const registered = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .send({ email: `e2e-overview-${Date.now()}@example.com`, password: "Password123!", name: "Overview", invitationCode: code })
      .expect(201);
    token = registered.body.accessToken;

    const categories = await call("get", "/categories", undefined, 200);
    const find = (name: string, type: string) => categories.find((c: any) => c.name === name && c.type === type);
    loans = find("Prestamos", "EXPENSE");
    food = categories.find((c: any) => c.type === "EXPENSE" && c.id !== loans.id);
    salary = categories.find((c: any) => c.type === "INCOME");

    a = await open("A", 1000);
    b = await open("B", 200);
    closed = await open("Closed", 100);
    const person = loans.subcategories[0].id;

    // October
    await transact(a, "EXPENSE", 80, "2026-10-10T10:00:00Z", { categoryId: loans.id, subcategoryId: person });
    await transact(a, "EXPENSE", 20, "2026-10-11T10:00:00Z", { categoryId: food.id });
    // November
    await transact(a, "INCOME", 300, "2026-11-02T10:00:00Z", { categoryId: salary.id });
    await transact(a, "EXPENSE", 70, "2026-11-03T10:00:00Z", { categoryId: loans.id, subcategoryId: person });
    await transact(a, "EXPENSE", 50, "2026-11-03T11:00:00Z", { categoryId: loans.id });
    await transact(a, "EXPENSE", 10.5, "2026-11-05T23:30:00Z");
    await transact(closed, "EXPENSE", 100, "2026-11-06T10:00:00Z");
    await call("post", "/transfers", { fromAccountId: a, toAccountId: b, amount: 150, currency: "EUR", date: "2026-11-10T10:00:00Z" }, 201);
    const converted = await transact(a, "EXPENSE", 25, "2026-11-15T10:00:00Z");
    await call("post", `/transactions/${converted}/convert-to-transfer`, { otherAccountId: b }, 201);
    const deleted = await transact(a, "EXPENSE", 999, "2026-11-16T10:00:00Z");
    await call("delete", `/transactions/${deleted}`, undefined, 204);
    // A is at 894.5: +5.5
    await call("post", `/accounts/${a}/adjustments`, { balance: 900, date: "2026-11-20T10:00:00Z" }, 201);
    // December, after the period
    await transact(a, "EXPENSE", 40, "2026-12-01T00:00:00.000Z");
    await call("delete", `/accounts/${closed}`, undefined, 204);
  }, 120000);

  afterAll(async () => {
    await closeSharedTestApp();
  });

  it("should balance one account, with its transfers, adjustment and converted transaction", async () => {
    const { summary, currency, comparison } = await overview({ ...NOVEMBER, accountId: a });

    expect(currency).toBe("EUR");
    expect(comparison).toBeNull();
    expect(summary).toEqual({
      openingBalance: 900,
      closingBalance: 900,
      income: 300,
      expenses: 130.5,
      net: 169.5,
      transfersIn: 0,
      transfersOut: 175,
      adjustments: 5.5,
      openings: 0,
      transactionCount: 4,
    });
    expectBalanced(summary);
    expect((await overview({ ...NOVEMBER, accountId: b })).summary).toMatchObject({ transfersIn: 175, transfersOut: 0, income: 0, expenses: 0 });
  });

  it("should cancel the transfers and include the closed account with all the accounts", async () => {
    const { summary, comparison } = await overview({ ...NOVEMBER, ...OCTOBER });

    expect(summary).toEqual({
      openingBalance: 1200,
      closingBalance: 1275,
      income: 300,
      expenses: 230.5,
      net: 69.5,
      transfersIn: 0,
      transfersOut: 0,
      adjustments: 5.5,
      openings: 0,
      transactionCount: 5,
    });
    expectBalanced(summary);
    expectBalanced(comparison.summary);
    // The end of October is the start of November
    expect(comparison.summary).toMatchObject({ openingBalance: 1300, closingBalance: 1200, expenses: 100, income: 0 });
    expect(comparison.changes).toEqual({
      income: { amount: 300, percentage: null },
      expenses: { amount: 130.5, percentage: 130.5 },
      net: { amount: 169.5, percentage: 169.5 },
    });
  });

  it("should count the openings of the period, and the closed account on its own", async () => {
    const september = { from: "2026-09-01T00:00:00.000Z", to: "2026-09-30T23:59:59.999Z", groupBy: "month" };
    const { summary, series } = await overview(september);
    expect(summary).toMatchObject({ openingBalance: 0, openings: 1300, closingBalance: 1300 });
    expect(series).toEqual([{ period: "2026-09", income: 0, expenses: 0, closingBalance: 1300 }]);

    const alone = await overview({ ...NOVEMBER, accountId: closed });
    expect(alone.summary).toMatchObject({ openingBalance: 100, expenses: 100, closingBalance: 0 });
  });

  it("should return every day, also the ones without movements", async () => {
    const { series, summary } = await overview(NOVEMBER);

    expect(series).toHaveLength(30);
    expect(series[0]).toEqual({ period: "2026-11-01", income: 0, expenses: 0, closingBalance: 1200 });
    expect(series[1]).toEqual({ period: "2026-11-02", income: 300, expenses: 0, closingBalance: 1500 });
    expect(series[29].closingBalance).toBe(summary.closingBalance);
    expect(series.reduce((sum: number, p: any) => sum + p.expenses, 0)).toBe(summary.expenses);
  });

  it("should group by the local day and leave the future without balance", async () => {
    const day = (series: any[], period: string) => series.find((p) => p.period === period).expenses;
    const utc = await overview({ ...NOVEMBER, accountId: a });
    expect([day(utc.series, "2026-11-05"), day(utc.series, "2026-11-06")]).toEqual([10.5, 0]);
    const madrid = await overview({ from: "2026-10-31T23:00:00.000Z", to: "2026-11-30T22:59:59.999Z", groupBy: "day", timeZone: "Europe/Madrid", accountId: a });
    expect(madrid.series).toHaveLength(30);
    expect([day(madrid.series, "2026-11-05"), day(madrid.series, "2026-11-06")]).toEqual([0, 10.5]);

    const start = Date.now() - 24 * 3600 * 1000;
    const future = await overview({ from: new Date(start).toISOString(), to: new Date(start + 5 * 24 * 3600 * 1000).toISOString(), groupBy: "day" });
    expect(future.series[0].closingBalance).not.toBeNull();
    expect(future.series[future.series.length - 1].closingBalance).toBeNull();
  });

  it("should return the categories with the ones that only exist in the comparison", async () => {
    const { categories } = await overview({ ...NOVEMBER, ...OCTOBER, accountId: a });

    expect(categories.map((c: any) => [c.type, c.categoryId, c.amount, c.previousAmount])).toEqual([
      ["INCOME", salary.id, 300, 0],
      ["EXPENSE", loans.id, 120, 80],
      ["EXPENSE", null, 10.5, 0],
      ["EXPENSE", food.id, 0, 20],
    ]);
    const [income, loan, unclassified, onlyBefore] = categories;
    expect(income).toMatchObject({ percentage: 100, change: { amount: 300, percentage: null } });
    expect(loan).toMatchObject({ name: "Prestamos", percentage: 92, change: { amount: 40, percentage: 50 } });
    expect(loan.subcategories).toEqual([
      { subcategoryId: loans.subcategories[0].id, name: loans.subcategories[0].name, amount: 70, percentage: 58.3, previousAmount: 80, change: { amount: -10, percentage: -12.5 } },
      { subcategoryId: null, name: null, amount: 50, percentage: 41.7, previousAmount: 0, change: { amount: 50, percentage: null } },
    ]);
    expect(unclassified.name).toBeNull();
    expect(onlyBefore).toMatchObject({ percentage: 0, change: { amount: -20, percentage: -100 } });
  });

  it("should not change when the account hides its balance", async () => {
    const before = await overview({ ...NOVEMBER, ...OCTOBER });
    await call("patch", `/accounts/${a}`, { balanceVisible: false, visibleInList: false }, 200);
    expect(await overview({ ...NOVEMBER, ...OCTOBER })).toEqual(before);
  });

  describe("accounts", () => {
    const sum = (accounts: any[], field: string) => accounts.reduce((total, account) => total + account[field], 0);

    it("should show in which accounts the savings ended up", async () => {
      // Own currency: the totals of the other tests do not change
      const [accountA, accountB, accountC, unused] = [await open("A", 5000, "GBP"), await open("B", 1000, "GBP"), await open("C", 200, "GBP"), await open("Unused", 10, "GBP")];
      await transact(unused, "EXPENSE", 10, "2026-10-05T10:00:00Z", {}, "GBP");
      await call("delete", `/accounts/${unused}`, undefined, 204);
      await transact(accountC, "INCOME", 2000, "2026-11-02T10:00:00Z", {}, "GBP");
      await transact(accountC, "EXPENSE", 600, "2026-11-03T10:00:00Z", {}, "GBP");
      const transfer = (toAccountId: string, amount: number, date: string) =>
        call("post", "/transfers", { fromAccountId: accountC, toAccountId, amount, currency: "GBP", date }, 201);
      await transfer(accountA, 1000, "2026-11-04T10:00:00Z");
      await transfer(accountB, 500, "2026-11-05T10:00:00Z");
      // After the period
      await transfer(accountA, 30, "2026-12-01T10:00:00Z");
      await call("patch", `/accounts/${accountB}`, { balanceVisible: false, visibleInList: false }, 200);

      const { accounts, summary } = await overview({ ...NOVEMBER, currency: "GBP" });

      const none = { income: 0, expenses: 0, net: 0, transfersIn: 0, transfersOut: 0, adjustments: 0, openings: 0, isActive: true };
      expect(accounts).toEqual([
        { ...none, accountId: accountA, name: "A", openingBalance: 5000, closingBalance: 6000, change: 1000, transfersIn: 1000 },
        { ...none, accountId: accountB, name: "B", openingBalance: 1000, closingBalance: 1500, change: 500, transfersIn: 500 },
        { ...none, accountId: accountC, name: "C", openingBalance: 200, closingBalance: 100, change: -100, income: 2000, expenses: 600, net: 1400, transfersOut: 1500 },
      ]);
      accounts.forEach(expectBalanced);
      expect(summary).toMatchObject({ net: 1400, transfersIn: 0, transfersOut: 0 });
      expect(sum(accounts, "change")).toBe(summary.closingBalance - summary.openingBalance);
      expect(sum(accounts, "transfersIn")).toBe(sum(accounts, "transfersOut"));
      // Before the period it was used: October shows it
      expect((await overview({ from: OCTOBER.compareFrom, to: OCTOBER.compareTo, groupBy: "day", currency: "GBP" })).accounts).toContainEqual({
        ...none, accountId: unused, name: "Unused", isActive: false, openingBalance: 10, closingBalance: 0, change: -10, expenses: 10, net: -10,
      });
    }, 60000);

    it("should match the summary and the same account on its own", async () => {
      const { accounts, summary } = await overview({ ...NOVEMBER, ...OCTOBER });

      expect(accounts.map((account: any) => account.accountId)).toEqual([b, a, closed]);
      expect(sum(accounts, "change")).toBeCloseTo(summary.closingBalance - summary.openingBalance, 6);
      for (const { accountId, name, isActive, change, ...amounts } of accounts) {
        const alone = await overview({ ...NOVEMBER, accountId });
        expect(alone.accounts).toBeNull();
        expect(alone.summary).toMatchObject(amounts);
      }
    }, 30000);
  });

  describe("monthStartDay", () => {
    // Year 2026 in Lisbon when months start on the 27th (Lisbon is UTC+0 in winter)
    const YEAR = { from: "2025-12-27T00:00:00.000Z", to: "2026-12-26T23:59:59.999Z", groupBy: "month", timeZone: "Europe/Lisbon", currency: "CHF" };
    const months = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"].map((month) => `2026-${month}`);
    const cycle = (series: any[], period: string) => series.find((p) => p.period === period);

    beforeAll(async () => {
      const chf = await open("Cycles", 1000, "CHF");
      for (const [amount, date] of [
        [1, "2026-11-26T23:30:00Z"], // Nov 26 23:30 in Lisbon → cycle 2026-11
        [2, "2026-11-27T00:30:00Z"], // Nov 27 00:30 → 2026-12
        [4, "2026-03-29T01:30:00Z"], // the hour after the change to summer time → 2026-04
        [8, "2026-04-26T22:30:00Z"], // Apr 26 23:30 in summer time → 2026-04
        [16, "2026-04-26T23:30:00Z"], // Apr 27 00:30 in summer time, still Apr 26 in UTC → 2026-05
        [32, "2026-10-25T01:30:00Z"], // the repeated hour of the change to winter time → 2026-10
        [64, "2026-10-27T00:30:00Z"], // Oct 27 00:30 → 2026-11
      ] as const) {
        await transact(chf, "INCOME", amount, date, {}, "CHF");
      }
    }, 60000);

    afterAll(async () => {
      await call("patch", "/users/me", { monthStartDay: 1 }, 200);
    });

    it("should put each day in the cycle that ends in its month, also across daylight saving changes", async () => {
      const { series, summary } = await overview({ ...YEAR, monthStartDay: 27 });

      expect(series.map((p: any) => p.period)).toEqual(months);
      expect(Object.fromEntries(series.filter((p: any) => p.income > 0).map((p: any) => [p.period, p.income]))).toEqual({
        "2026-04": 4 + 8,
        "2026-05": 16,
        "2026-10": 32,
        "2026-11": 1 + 64,
        "2026-12": 2,
      });
      expect(summary.income).toBe(127);
      expect(series.reduce((sum: number, p: any) => sum + p.income, 0)).toBe(summary.income);
      expect(cycle(series, "2026-11").closingBalance).toBe(1125);
    });

    it("should give calendar months with 1, like without the parameter", async () => {
      const calendar = { ...YEAR, from: "2026-01-01T00:00:00.000Z", to: "2026-12-31T23:59:59.999Z" };
      const withOne = await overview({ ...calendar, monthStartDay: 1 });
      expect(withOne).toEqual(await overview(calendar));
      expect(withOne.series.map((p: any) => p.period)).toEqual(months);
      expect(cycle(withOne.series, "2026-11").income).toBe(1 + 2);
      expect(cycle(withOne.series, "2026-04").income).toBe(8 + 16);
    });

    it("should validate the profile field and use it by default, after the query parameter", async () => {
      for (const monthStartDay of [0, 29, "27", 2.5]) {
        await call("patch", "/users/me", { monthStartDay }, 400);
      }
      expect(await call("patch", "/users/me", { monthStartDay: 27 }, 200)).toMatchObject({ monthStartDay: 27 });
      expect(await call("get", "/auth/me", undefined, 200)).toMatchObject({ monthStartDay: 27 });
      // name still works on its own and keeps monthStartDay
      expect(await call("patch", "/users/me", { name: "Overview" }, 200)).toMatchObject({ name: "Overview", monthStartDay: 27 });

      const byProfile = await overview(YEAR);
      expect(byProfile).toEqual(await overview({ ...YEAR, monthStartDay: 27 }));
      expect(cycle((await overview({ ...YEAR, monthStartDay: 1 })).series, "2026-11").income).toBe(1 + 2);
    });
  });

  it("should only use the accounts of the currency", async () => {
    const { summary, currency, categories } = await overview({ ...NOVEMBER, currency: "USD" });
    expect(currency).toBe("USD");
    expect(summary).toMatchObject({ openingBalance: 0, closingBalance: 0, transactionCount: 0 });
    expect(categories).toEqual([]);
  });

  it("should reject invalid queries and accounts of other users", async () => {
    await overview({ ...NOVEMBER, from: "2026-12-01T00:00:00.000Z" }, 400);
    await overview({ ...NOVEMBER, compareFrom: OCTOBER.compareFrom }, 400);
    await overview({ ...NOVEMBER, timeZone: "Europe/Nowhere" }, 400);
    await overview({ ...NOVEMBER, from: "2025-01-01T00:00:00.000Z" }, 400);
    await overview({ ...NOVEMBER, accountId: "missing" }, 404);

    await request(app.getHttpServer())
      .get("/api/v1/statistics/overview")
      .query({ ...NOVEMBER, accountId: a })
      .set("Authorization", `Bearer ${getAccessToken()}`)
      .expect(404);
  });
});
