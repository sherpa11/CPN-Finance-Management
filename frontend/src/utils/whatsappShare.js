import { formatINR, formatDate } from './formatters';

/**
 * Safely encode and open a prefilled WhatsApp message via official wa.me link.
 * Works across mobile WhatsApp and desktop WhatsApp Web, allowing the admin to pick the recipient.
 */
export function openWhatsAppShare(messageText) {
  if (!messageText) return;
  const encoded = encodeURIComponent(messageText);
  const url = `https://wa.me/?text=${encoded}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

function formatLastDueDateValue(dateVal, isTamil = false) {
  if (!dateVal) {
    return isTamil ? 'இன்னும் செலுத்தவில்லை' : 'Not Yet Paid';
  }
  return formatDate(dateVal);
}

/**
 * Standardized Customer Financial Statement WhatsApp message matching the Print Preview values exactly.
 */
export function buildCustomerFinancialStatementWhatsAppText(data = {}, isTamil = false) {
  const {
    customerName = '—',
    statementDate = new Date(),
    grossPrincipal = 0,
    lastDuePaidDate = null,
    balanceDueInterest = 0,
    outstandingPrincipal = 0,
    outstandingInterest = 0,
    penaltyOutstanding = 0,
    isDailyCollection = false,
    totalOutstanding = 0,
    loanCode = '',
    financeTypeLabel = '',
  } = data;

  const lines = [
    'CPN RAJA – FINANCE MANAGEMENT SYSTEM',
    financeTypeLabel ? `${financeTypeLabel}${loanCode ? ` (${loanCode})` : ''}` : (loanCode ? `Account: ${loanCode}` : 'CUSTOMER FINANCIAL STATEMENT'),
    '',
    `${isTamil ? 'வாடிக்கையாளர் பெயர்' : 'Customer Name'}: ${customerName}`,
    `${isTamil ? 'தேதி' : 'Date'}: ${formatDate(statementDate)}`,
    '',
    `${isTamil ? 'அசல் தொகை' : 'Principal'}: ${formatINR(grossPrincipal)}`,
    `${isTamil ? 'கடைசி தவணை செலுத்திய தேதி' : 'Last Due Paid Date'}: ${formatLastDueDateValue(lastDuePaidDate, isTamil)}`,
    `${isTamil ? 'செலுத்த வேண்டிய வட்டி' : 'Balance Due Interest'}: ${formatINR(balanceDueInterest)}`,
    '',
    '--------------------------------',
    '',
    `${isTamil ? 'நிலுவை அசல்' : 'Outstanding Principal'}: ${formatINR(outstandingPrincipal)}`,
    `${isTamil ? 'நிலுவை வட்டி' : 'Outstanding Interest'}: ${formatINR(outstandingInterest)}`,
  ];

  if (isDailyCollection && Number(penaltyOutstanding) > 0) {
    lines.push(`${isTamil ? 'தாமத அபராதம்' : 'Overdue Penalty'}: ${formatINR(penaltyOutstanding)}`);
  }

  lines.push('');
  lines.push(`${isTamil ? 'மொத்த நிலுவை' : 'TOTAL OUTSTANDING'}: ${formatINR(totalOutstanding)}`);

  return lines.join('\n');
}

/**
 * Receipt Voucher WhatsApp message
 */
export function buildReceiptWhatsAppText(receipt = {}, isTamil = false) {
  if (!receipt) return '';
  const typeLabel =
    receipt.vattiType === 'MONTHLY'
      ? 'Monthly Finance'
      : receipt.vattiType === 'DAILY'
      ? 'Daily Finance'
      : receipt.vattiType === 'DAILY_COLLECTION' || receipt.vattiType === 'MEATER'
      ? 'Daily Collection'
      : receipt.vattiType || '';

  const lines = [
    'CPN RAJA – FINANCE MANAGEMENT SYSTEM',
    receipt.isUpfrontInterest || receipt.collectionType === 'UPFRONT_INTEREST'
      ? 'UPFRONT INTEREST COLLECTION RECEIPT'
      : 'PAYMENT COLLECTION RECEIPT',
    '',
    `Receipt #: ${receipt.receiptNumber || '—'}`,
    `Date: ${formatDate(receipt.paymentDate)}`,
    `Customer Name: ${receipt.customerName || '—'}`,
    `Loan Account: ${receipt.loanCode || '—'}${typeLabel ? ` (${typeLabel})` : ''}`,
    '',
    `Principal Repaid: ${formatINR(receipt.principalAllocationRupees || 0)}`,
    `Interest Repaid: ${formatINR(receipt.interestAllocationRupees || 0)}`,
  ];

  if (Number(receipt.penaltyAllocationRupees || 0) > 0) {
    lines.push(`Penalty Repaid: ${formatINR(receipt.penaltyAllocationRupees)}`);
  }

  lines.push(
    `Total Received: ${formatINR(receipt.totalAmountRupees || 0)} (${(receipt.paymentMethod || 'CASH').toUpperCase()})`,
    '',
    '--------------------------------',
    `Remaining Principal: ${formatINR(receipt.remainingPrincipalRupees || 0)}`,
    `Remaining Interest: ${formatINR(receipt.remainingInterestRupees || 0)}`,
  );

  if (Number(receipt.penaltyOutstandingRupees || 0) > 0) {
    lines.push(`Penalty Outstanding: ${formatINR(receipt.penaltyOutstandingRupees)}`);
  }

  lines.push(`TOTAL OUTSTANDING: ${formatINR(receipt.totalRemainingRupees || 0)}`);

  return lines.join('\n');
}

/**
 * Chit Fund Group Report WhatsApp message
 */
export function buildChitGroupReportWhatsAppText({ group, reportType, month, summary = {} }) {
  const titleMap = {
    'monthly-collection': 'Monthly Collection Report',
    'member-pending': 'Member Pending Report',
    'payout-settlement': 'Winner Payout & Settlement Report',
    'dividend-commission': 'Foreman Commission & Dividend Report',
    'ledger-statement': 'Group Ledger Statement',
    'member-statement': 'Member-wise Overall Statement',
  };

  const lines = [
    'CPN RAJA – CHIT FUND MANAGEMENT',
    titleMap[reportType] || 'Chit Fund Report',
    '',
    `Group: ${group?.name || '—'} (${group?.chitId || '—'})`,
    `Month Filter: ${month === 'ALL' ? 'All Months' : `Month ${month}`}`,
    `Date: ${formatDate(new Date())}`,
    '',
  ];

  if (summary.totalExpected !== undefined) {
    lines.push(`Total Expected: ${formatINR(summary.totalExpected)}`);
  }
  if (summary.totalCollected !== undefined) {
    lines.push(`Total Collected: ${formatINR(summary.totalCollected)}`);
  }
  if (summary.totalPending !== undefined) {
    lines.push(`Balance Pending: ${formatINR(summary.totalPending)}`);
  }
  if (summary.extraNote) {
    lines.push('', summary.extraNote);
  }

  return lines.join('\n');
}

/**
 * Chit Fund Member Statement WhatsApp message
 */
export function buildChitMemberStatementWhatsAppText(memberData) {
  if (!memberData) return '';
  const { member, group, summary } = memberData;
  return [
    'CPN RAJA – CHIT FUND STATEMENT',
    '',
    `Member: ${member?.name || '—'} (Slot ${String(member?.memberNumber || 0).padStart(2, '0')})`,
    `Group: ${group?.name || '—'} (${group?.chitId || '—'})`,
    `Date: ${formatDate(new Date())}`,
    '',
    `Total Expected: ${formatINR(summary?.totalExpectedRupees || 0)}`,
    `Total Received: ${formatINR(summary?.totalReceivedRupees || 0)}`,
    `Balance Pending: ${formatINR(summary?.totalBalanceRupees || 0)}`,
    `Status: ${summary?.status || '—'} (${summary?.totalPaymentsCount || 0} Receipts)`,
  ].join('\n');
}

/**
 * Moi / Seer Person History WhatsApp message
 */
export function buildMoiSeerPersonWhatsAppText(viewingPerson) {
  if (!viewingPerson?.person) return '';
  const { person, contributions = [] } = viewingPerson;
  const lines = [
    'CPN RAJA – மொய் / சீர் STATEMENT',
    '',
    `Person: ${person.name} (${person.personId || ''})`,
    `Location: ${person.village || ''}${person.district ? `, ${person.district}` : ''}`,
    `Date: ${formatDate(new Date())}`,
    '',
    `Total Money Contributed: ${formatINR(person.totalMoneyRupees || 0)}`,
    `Material Gifts Count: ${person.totalMaterialCount || 0}`,
    `Total Entries: ${contributions.length}`,
  ];

  if (contributions.length > 0) {
    lines.push('', 'Recent Entries:');
    contributions.slice(0, 5).forEach((c) => {
      const val =
        c.contributionType === 'MONEY'
          ? formatINR(c.amountRupees || 0)
          : `${c.materialName} (${c.quantity})`;
      lines.push(`• ${formatDate(c.contributionDate)}: ${val}`);
    });
  }

  return lines.join('\n');
}

/**
 * Moi / Seer Report WhatsApp message
 */
export function buildMoiSeerReportWhatsAppText({ reportType, reportData, reportDate, reportStartDate, reportEndDate }) {
  if (!reportData) return '';
  const lines = ['CPN RAJA – மொய் / சீர் REPORT', `Date: ${formatDate(new Date())}`, ''];

  if (reportType === 'daily') {
    lines.push(
      `Report: Daily Moi/Seer (${formatDate(reportData.reportDate || reportDate)})`,
      `People Recorded: ${reportData.summary?.peopleRecordedToday || 0}`,
      `Total Money Received: ${formatINR(reportData.summary?.moneyReceivedRupees || 0)}`,
      `Material Gifts: ${reportData.summary?.materialsReceivedCount || 0}`,
      `Total Entries: ${reportData.summary?.totalRecordsToday || 0}`
    );
  } else if (reportType === 'date-wise') {
    lines.push(
      `Report: Date-wise (${formatDate(reportData.startDate || reportStartDate)} to ${formatDate(reportData.endDate || reportEndDate)})`,
      `Total Money Received: ${formatINR(reportData.summary?.totalMoneyRupees || 0)}`,
      `Material Entries: ${reportData.summary?.totalMaterialEntries || 0}`,
      `Total Records: ${reportData.summary?.totalRecords || 0}`
    );
  } else {
    lines.push(`Report Type: ${reportType.replace(/-/g, ' ').toUpperCase()}`);
    if (reportData.districts) lines.push(`Districts Listed: ${reportData.districts.length}`);
    if (reportData.villages) lines.push(`Villages Listed: ${reportData.villages.length}`);
    if (reportData.materials) lines.push(`Materials Listed: ${reportData.materials.length}`);
    if (reportData.persons) lines.push(`Persons Listed: ${reportData.persons.length}`);
  }

  return lines.join('\n');
}

/**
 * Due Management Schedule WhatsApp message
 */
export function buildDueScheduleWhatsAppText({ filter, dues = [], total = 0 }) {
  const totalOut = dues.reduce((acc, d) => acc + Number(d.totalOutstandingRupees || 0), 0);
  const lines = [
    'CPN RAJA – DUE MANAGEMENT SCHEDULE',
    `Filter: ${filter} | Date: ${formatDate(new Date())}`,
    `Total Accounts: ${total} | Visible Outstanding Total: ${formatINR(totalOut)}`,
    '',
  ];

  dues.slice(0, 10).forEach((d, idx) => {
    lines.push(
      `${idx + 1}. ${d.customerName} (${d.loanId}) – ${formatINR(d.totalOutstandingRupees)} | Due: ${formatDate(d.dueDate)}`
    );
  });

  if (dues.length > 10) {
    lines.push(`...and ${dues.length - 10} more accounts.`);
  }

  return lines.join('\n');
}

/**
 * Daily Collection Field Sheet WhatsApp message
 */
export function buildDailyCollectionSheetWhatsAppText({ sheetDate, sheetData = [] }) {
  const totalExpected = sheetData.reduce((s, r) => s + Number(r.expectedRupees || 0), 0);
  const totalCollected = sheetData.reduce((s, r) => s + Number(r.collectedRupees || 0), 0);
  const lines = [
    'CPN RAJA – DAILY COLLECTION SHEET',
    `Sheet Date: ${formatDate(sheetDate)}`,
    `Accounts Scheduled: ${sheetData.length}`,
    `Total Expected: ${formatINR(totalExpected)}`,
    `Total Collected: ${formatINR(totalCollected)}`,
    '',
  ];

  sheetData.slice(0, 10).forEach((r, idx) => {
    lines.push(
      `${idx + 1}. ${r.customerName} (${r.accountId}, Day ${r.dayNumber}) – Exp: ${formatINR(r.expectedRupees)} | Coll: ${formatINR(r.collectedRupees)}`
    );
  });

  if (sheetData.length > 10) {
    lines.push(`...and ${sheetData.length - 10} more entries.`);
  }

  return lines.join('\n');
}

/**
 * Cash in Hand (Irupu / இருப்பு) Summary WhatsApp message
 */
export function buildIrupuCashRegisterWhatsAppText({ periodLabel, summary = {} }) {
  return [
    'CPN RAJA – இருப்பு (CASH IN HAND REGISTER)',
    `Period: ${periodLabel} | Date: ${formatDate(new Date())}`,
    '',
    `Opening Balance: ${formatINR(summary.openingBalanceRupees || 0)}`,
    `Monthly Finance Inflow: ${formatINR(summary.monthlyFinanceCashRupees || 0)}`,
    `Daily Collection Inflow: ${formatINR(summary.dailyCollectionCashRupees || 0)}`,
    `Daily Finance Inflow: ${formatINR(summary.dailyFinanceCashRupees || 0)}`,
    `Investments Added: ${formatINR(summary.investmentRupees || 0)}`,
    `Total Outflows: ${formatINR(summary.totalOutflowsRupees || 0)}`,
    '--------------------------------',
    `CLOSING CASH IN HAND: ${formatINR(summary.closingBalanceRupees || 0)}`,
  ].join('\n');
}

/**
 * Financial Reports WhatsApp summary message
 */
export function buildFinancialReportWhatsAppText({ reportTitle, summaryLines = [] }) {
  return [
    'CPN RAJA – FINANCIAL REPORT',
    reportTitle || 'Financial Summary',
    `Generated: ${formatDate(new Date())}`,
    '',
    ...summaryLines,
  ].join('\n');
}
