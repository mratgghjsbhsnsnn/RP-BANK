// Pure accounting helpers for RP macroeconomic cycles.
// Kept free of Discord and database dependencies so the core cash-flow rules can be tested.

export function calculateInterestFlows(debts = []) {
  let interestQ = 0;
  let domesticInterestQ = 0;
  const lenderIncome = new Map();

  for (const debt of debts) {
    if (!debt || debt.status === "repaid") continue;
    const principal = Number(debt.principal) || 0;
    const rate = Number(debt.rate) || 0;
    if (!(principal > 0) || !(rate > 0)) continue;
    const amount = principal * rate / 400;
    interestQ += amount;
    if (debt.kind === "domestic") domesticInterestQ += amount;
    if (debt.kind === "country" && debt.lender) {
      lenderIncome.set(String(debt.lender).toUpperCase(), (lenderIncome.get(String(debt.lender).toUpperCase()) || 0) + amount);
    }
  }

  const externalInterestQ = Math.max(0, interestQ - domesticInterestQ);
  return {
    interestQ,
    domesticInterestQ,
    externalInterestQ,
    interestCirculation: domesticInterestQ - externalInterestQ,
    lenderIncome,
  };
}

export function moneySupplyAfter({ money = 0, growth = 0, inflation = 0, printed = 0, taxRevenue = 0, governmentSpending = 0, interestCirculation = 0 } = {}) {
  const base = Number(money) || 0;
  const g = Number(growth) || 0;
  const inf = Number(inflation) || 0;
  const print = Number(printed) || 0;
  const tax = Number(taxRevenue) || 0;
  const spend = Number(governmentSpending) || 0;
  const interest = Number(interestCirculation) || 0;
  return Math.max(0, base * (1 + (g + inf) / 400) + print - tax + spend + interest);
}


export function localSpendingFlow(amount) {
  const value = Math.max(0, Number(amount) || 0);
  return { moneySupplyDelta: value, circulation: value };
}

export function reservesAfterFlows({ reserves = 0, quarterGdp = 0, tradeBalancePct = 0, externalInterest = 0 } = {}) {
  return Math.max(0, (Number(reserves) || 0) + (Number(quarterGdp) || 0) * (Number(tradeBalancePct) || 0) / 100 - (Number(externalInterest) || 0));
}

export function tickCycleComplete({ force = false, priorDay, day, processableCodes = [], completedCodes = [], pendingPayments = 0, pendingPhases = 0 } = {}) {
  if (force || priorDay !== day) return false;
  const done = completedCodes instanceof Set ? completedCodes : new Set(completedCodes);
  return processableCodes.every(code => done.has(code)) && Number(pendingPayments) === 0 && Number(pendingPhases) === 0;
}


export function quarterLedgerEntries({ treasury = 0, taxRevenue = 0, governmentSpending = 0, domesticInterest = 0, externalInterest = 0 } = {}) {
  const before = Number(treasury) || 0;
  const tax = Math.max(0, Number(taxRevenue) || 0);
  const spend = Math.max(0, Number(governmentSpending) || 0);
  const domestic = Math.max(0, Number(domesticInterest) || 0);
  const external = Math.max(0, Number(externalInterest) || 0);
  const afterTax = before + tax;
  const afterSpend = Math.max(0, afterTax - spend);
  const afterDomestic = Math.max(0, afterSpend - domestic);
  const afterExternal = Math.max(0, afterDomestic - external);
  return [
    { kind: "tax_income", amount: tax, signed: tax, balance: afterTax, category: "tax", purpose: "เก็บภาษีอัตโนมัติประจำไตรมาส", suffix: "tax", circulation: -tax },
    { kind: "budget_spend", amount: spend, signed: -spend, balance: afterSpend, category: "budget", purpose: "รายจ่ายงบประมาณรัฐหมุนกลับสู่ภาคเอกชน", suffix: "spend", circulation: spend },
    { kind: "interest_domestic", amount: domestic, signed: -domestic, balance: afterDomestic, category: "interest", purpose: "จ่ายดอกเบี้ยพันธบัตรในประเทศ เงินกลับสู่ผู้ถือพันธบัตรและหมุนเวียนในตลาด", suffix: "interest-domestic", circulation: domestic },
    { kind: "interest_external", amount: external, signed: -external, balance: afterExternal, category: "interest", purpose: "จ่ายดอกเบี้ยเจ้าหนี้ต่างประเทศ เงินไหลออกจากปริมาณเงินในประเทศและทุนสำรอง", suffix: "interest-external", circulation: -external },
  ];
}
