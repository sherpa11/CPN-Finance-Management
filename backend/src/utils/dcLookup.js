const DailyCollectionAccount = require('../models/DailyCollectionAccount');

/**
 * Batch-load DailyCollectionAccount schedule metadata for DAILY_COLLECTION loans
 * in a single lean query so lastDuePaidDate and DC details are resolved accurately without N+1 queries.
 */
async function buildDailyCollectionAccountMap(loans = []) {
  if (!Array.isArray(loans) || loans.length === 0) return new Map();

  const dcLoans = loans.filter((l) => l && (l.vattiType === 'DAILY_COLLECTION' || l.vattiType === 'MEATER'));
  if (dcLoans.length === 0) return new Map();

  const loanIds = dcLoans.map((l) => l._id).filter(Boolean);
  const loanCodes = dcLoans.map((l) => l.loanId).filter(Boolean);

  const orConditions = [];
  if (loanIds.length > 0) orConditions.push({ loanId: { $in: loanIds } });
  if (loanCodes.length > 0) orConditions.push({ loanCode: { $in: loanCodes } });
  if (orConditions.length === 0) return new Map();

  const dcAccounts = await DailyCollectionAccount.find({ $or: orConditions })
    .select('loanId loanCode accountId daysCompleted totalDurationDays expectedCompletionDate schedule.dayNumber schedule.status schedule.scheduledDate schedule.paymentDate legacyLastPaidThroughDate')
    .lean();

  const map = new Map();
  for (const acc of dcAccounts) {
    if (acc.loanId) map.set(String(acc.loanId), acc);
    if (acc.loanCode) map.set(String(acc.loanCode), acc);
  }
  return map;
}

function getLinkedDcAccount(map, loan) {
  if (!map || !loan) return null;
  return map.get(String(loan._id)) || map.get(String(loan.loanId)) || null;
}

module.exports = {
  buildDailyCollectionAccountMap,
  getLinkedDcAccount,
};
