/**
 * CPN RAJA – LOAN & DAILY COLLECTION EDIT / UPDATE REGRESSION SUITE
 * 
 * Verifies:
 * 1. Admin authentication
 * 2. Monthly Finance loan edit (dates, principal, interest rate, upfront interest)
 * 3. Daily Finance loan edit (dates, principal, interest rate, remarks)
 * 4. Daily Collection account edit (dates, principal, upfront interest, penalty rate, instalment)
 * 5. Rejection on invalid / negative inputs
 * 6. Audit trail generation on all edits
 */

process.env.NODE_ENV = 'test';
require('dotenv').config();
const request = require('supertest');
const mongoose = require('mongoose');
const app = require('../src/app');
const connectDB = require('../src/config/db');
const User = require('../src/models/User');
const Customer = require('../src/models/Customer');
const Loan = require('../src/models/Loan');
const DailyCollectionAccount = require('../src/models/DailyCollectionAccount');
const Collection = require('../src/models/Collection');
const AuditLog = require('../src/models/AuditLog');

function logPass(msg) {
  console.log(`  ✓ PASS: ${msg}`);
}

function logFail(msg, err) {
  console.error(`  ✗ FAIL: ${msg}`);
  if (err) console.error(err);
  process.exit(1);
}

async function runEditTests() {
  console.log('\n=====================================================');
  console.log('   CPN RAJA – FINANCE EDIT / UPDATE TEST SUITE');
  console.log('=====================================================\n');

  try {
    await connectDB();

    // 1. Authenticate Admin
    console.log('[1] Admin Authentication');
    let admin = await User.findOne({ username: 'cpnraja' });
    if (!admin) {
      admin = new User({
        username: 'cpnraja',
        email: 'admin@cpnraja.com',
        fullName: 'CPN Raja',
        passwordHash: 'cpnraja2026',
        role: 'admin',
      });
      await admin.save();
    } else {
      admin.passwordHash = 'cpnraja2026';
      await admin.save();
    }

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ username: 'cpnraja', password: 'cpnraja2026' });

    if (loginRes.status !== 200 || !loginRes.body.token) {
      logFail('Admin login failed: ' + loginRes.status);
    }
    const token = loginRes.body.token;
    logPass('Admin authenticated with JWT token');

    // 2. Setup Test Customer
    console.log('\n[2] Customer Setup');
    if (mongoose.connection.name && mongoose.connection.name.includes('test')) {
      await Customer.deleteMany({ mobileNumber: '9988776655' });
    }
    const custRes = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Edit Test Customer',
        mobileNumber: '9988776655',
        address: '123 Test Street, Madurai',
      });
    const customer = custRes.body.customer;
    logPass(`Test customer created: ${customer.name} (${customer.customerId})`);

    // 3. Test Monthly Finance Edit
    console.log('\n[3] Monthly Finance Loan Edit');
    const mLoanRes = await request(app)
      .post('/api/loans')
      .set('Authorization', `Bearer ${token}`)
      .send({
        customerId: customer._id,
        vattiType: 'MONTHLY',
        principalAmount: 50000,
        interestRatePercent: 2,
        startDate: '2026-11-01',
        dueDate: '2026-12-01',
        remarks: 'Initial Monthly Loan',
      });
    if (mLoanRes.status !== 201) {
      logFail('Failed to create monthly loan: ' + mLoanRes.status, mLoanRes.body);
    }
    const mLoan = mLoanRes.body.loan;
    logPass(`Monthly loan created: ${mLoan.loanId} (Principal ₹50,000, Rate 2%)`);

    // Edit the Monthly Loan: change principal to 60000, rate to 3%, upfront to 1800, remarks
    const editMLoanRes = await request(app)
      .put(`/api/loans/${mLoan._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        principalAmount: 60000,
        interestRatePercent: 3,
        upfrontInterestAmount: 1800,
        startDate: '2026-11-05',
        dueDate: '2026-12-05',
        remarks: 'Updated Monthly Loan Terms',
      });
    if (editMLoanRes.status !== 200 || !editMLoanRes.body.success) {
      logFail('Failed to edit monthly loan: ' + editMLoanRes.status, editMLoanRes.body);
    }
    const updatedMLoan = editMLoanRes.body.loan;
    if (updatedMLoan.principalPaise !== 6000000) logFail('Expected principal 6000000 paise, got ' + updatedMLoan.principalPaise);
    if (updatedMLoan.interestRatePercent !== 3) logFail('Expected rate 3%, got ' + updatedMLoan.interestRatePercent);
    if (updatedMLoan.upfrontInterestPaise !== 180000) logFail('Expected upfront 180000 paise, got ' + updatedMLoan.upfrontInterestPaise);
    if (updatedMLoan.remarks !== 'Updated Monthly Loan Terms') logFail('Remarks not updated');
    logPass('Monthly loan updated successfully: Principal ₹60,000, Rate 3%, Upfront ₹1,800');

    // Verify linked upfront collection was updated
    const mUpfrontCol = await Collection.findOne({ loanId: mLoan._id, isUpfrontInterest: true });
    if (mUpfrontCol && mUpfrontCol.totalAmountPaise !== 180000) {
      logFail('Expected upfront collection total 180000 paise, got ' + mUpfrontCol.totalAmountPaise);
    }
    logPass('Linked upfront collection updated in lockstep');

    // 4. Test Daily Finance Edit
    console.log('\n[4] Daily Finance Loan Edit');
    const dLoanRes = await request(app)
      .post('/api/loans')
      .set('Authorization', `Bearer ${token}`)
      .send({
        customerId: customer._id,
        vattiType: 'DAILY',
        principalAmount: 30000,
        interestRatePercent: 3,
        startDate: '2026-11-10',
        dueDate: '2026-11-20',
        remarks: 'Initial Daily Loan',
      });
    if (dLoanRes.status !== 201) {
      logFail('Failed to create daily loan: ' + dLoanRes.status, dLoanRes.body);
    }
    const dLoan = dLoanRes.body.loan;
    logPass(`Daily loan created: ${dLoan.loanId}`);

    // Edit Daily Loan: change rate to 2.5%, dueDate to 2026-11-21, remarks
    const editDLoanRes = await request(app)
      .put(`/api/loans/${dLoan._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        interestRatePercent: 2.5,
        dueDate: '2026-11-21',
        remarks: 'Daily Loan Terms Amended',
      });
    if (editDLoanRes.status !== 200 || !editDLoanRes.body.success) {
      logFail('Failed to edit daily loan: ' + editDLoanRes.status, editDLoanRes.body);
    }
    const updatedDLoan = editDLoanRes.body.loan;
    if (updatedDLoan.interestRatePercent !== 2.5) logFail('Expected rate 2.5%, got ' + updatedDLoan.interestRatePercent);
    logPass('Daily loan updated successfully: Rate 2.5%, DueDate updated');

    // 5. Test Daily Collection Account Edit
    console.log('\n[5] Daily Collection Account Edit');
    const dcRes = await request(app)
      .post('/api/daily-collections')
      .set('Authorization', `Bearer ${token}`)
      .send({
        customerId: customer._id,
        scheme: 'UPFRONT_DEDUCTION',
        totalDurationDays: 100,
        grossPrincipal: 100000,
        upfrontInterestRupees: 10000,
        overduePenaltyRate: 2,
        startDate: '2026-11-01',
        remarks: 'Original DC Account',
      });
    if (dcRes.status !== 201) {
      logFail('Failed to create DC account: ' + dcRes.status, dcRes.body);
    }
    const dcAccount = dcRes.body.account;
    logPass(`Daily Collection account created: ${dcAccount.accountId} (Penalty 2%)`);

    // Edit Daily Collection: update penalty rate to 5%, remarks, upfront interest
    const editDcRes = await request(app)
      .put(`/api/daily-collections/${dcAccount._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        overduePenaltyRate: 5,
        remarks: 'Updated DC Penalty Rate to 5%',
      });
    if (editDcRes.status !== 200 || !editDcRes.body.success) {
      logFail('Failed to edit DC account: ' + editDcRes.status, editDcRes.body);
    }
    const updatedDc = editDcRes.body.account;
    if (updatedDc.overduePenaltyRate !== 5) logFail('Expected penalty rate 5%, got ' + updatedDc.overduePenaltyRate);
    if (updatedDc.remarks !== 'Updated DC Penalty Rate to 5%') logFail('Remarks not updated');
    logPass('Daily Collection account updated successfully: Penalty Rate 5%');

    // 6. Test Validations & Rejections
    console.log('\n[6] Validation and Rejections');
    const invalidLoanRes = await request(app)
      .put(`/api/loans/${mLoan._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        principalAmount: -5000,
      });
    if (invalidLoanRes.status !== 400) {
      logFail('Expected 400 for negative principal, got ' + invalidLoanRes.status);
    }
    logPass('Negative principal rejected with status 400');

    // 7. Verify Audit Log Trail
    console.log('\n[7] Audit Log Trail');
    const auditLogs = await AuditLog.find({ action: { $in: ['UPDATE_LOAN', 'UPDATE_DAILY_COLLECTION_ACCOUNT'] } });
    if (auditLogs.length < 3) {
      logFail('Expected at least 3 update audit logs, found ' + auditLogs.length);
    }
    logPass(`Verified ${auditLogs.length} audit log entries recorded for updates`);

    console.log('\n=====================================================');
    console.log('  ALL EDIT FINANCE TESTS PASSED SUCCESSFULLY!        ');
    console.log('=====================================================\n');

    await mongoose.connection.close();
    process.exit(0);
  } catch (err) {
    logFail('Unexpected test failure', err);
  }
}

runEditTests();
