import {expect,test} from '@playwright/test';
const path='/tools/token-spend-dashboard/';
const original='date,model,input_tokens,output_tokens,cost_usd\n2026-12-01,original-fixture,10,5,3.25';
const analyze=(page,csv,columns)=>page.evaluate(({csv,columns})=>window.JBTokens.analyzeCSV(columns?{csv,columns}:{csv}),{csv,columns});
test.beforeEach(async({page})=>{await page.goto(path)});
test('agent rejects explicit non-USD observed header or scaled cost unit',async({page})=>{
 for(const [header,code] of [['cost_eur','UNSUPPORTED_CURRENCY'],['cost_jpy','UNSUPPORTED_CURRENCY'],['amount_cents','UNSUPPORTED_UNIT'],['cost_usd_micros','UNSUPPORTED_UNIT'],['cost_gbp','UNSUPPORTED_CURRENCY'],['costEUR','UNSUPPORTED_CURRENCY'],['cost_euros','UNSUPPORTED_CURRENCY'],['amountCents','UNSUPPORTED_UNIT']]){
  const result=await analyze(page,'model,input_tokens,'+header+'\nfixture,100,12');
  expect(result.status).toBe('error');expect(result.result).toBeNull();expect(result.errors[0]).toMatchObject({code,column:2,record:null});
 }
});
test('agent rejects explicit mixed or missing currency and accepts exact USD header ignoring currency metadata',async({page})=>{
 for(const cur of ['EUR','JPY','']){
  const r=await analyze(page,'model,cost_usd,currency\nfirst,1,USD\nsecond,2,'+cur);expect(r.status).toBe('error');expect(r.errors[0]).toMatchObject({code:'UNSUPPORTED_CURRENCY',record:2,column:2});
 }
 const r=await analyze(page,'model,cost_currency,cost_usd\nfixture,usd,2');expect(r.status).toBe('complete');expect(r.result.total_cost_usd).toBe(2);
});
test('malformed grouping, embedded dollars and whitespace cannot convert into observed USD or tokens',async({page})=>{
 for(const [col,value,index] of [['input_tokens','1,2',1],['input_tokens','$12',1],['input_tokens','1 2',1],['cost_usd','$1$2',2],['cost_usd','1,2',2],['cost_usd','12 dollars',2]]){
  const csv='model,input_tokens,cost_usd\nfixture,'+(col==='input_tokens'?'"'+value+'",1':'10,"'+value+'"');
  const r=await analyze(page,csv);expect(r.status).toBe('error');expect(r.errors[0]).toMatchObject({code:'INVALID_NUMBER',record:1,column:index});
 }
});
test('valid grouped USD, negative credit, zero, exponent and explicit absent cost retain v1 semantics',async({page})=>{
 const r=await analyze(page,'\uFEFFmodel,input_tokens,output_tokens,cost_usd,currency\nfixture,"1,000",2e2,"$1,234.56",USD\nfixture,0,0,-$0.50,usd\nfixture,0,0,0,USD');
 expect(r.status).toBe('complete');expect(r.result.total_cost_usd).toBeCloseTo(1234.06,6);expect(r.result.input_tokens).toBe(1000);expect(r.result.output_tokens).toBe(200);
 const blank=await analyze(page,'model,input_tokens,cost_usd\nfixture,12,');expect(blank.errors[0].code).toBe('INVALID_NUMBER');
 const estimated=await analyze(page,'model,input_tokens,cost_eur\nfixture,12,10',{cost:-1});expect(estimated.status).toBe('partial');
});
test('interactive bad currency or number retains prior valid ledger and corrected USD recovers',async({page})=>{
 await page.locator('#csvInput').fill(original);await expect(page.locator('#statGrid')).toContainText('$3.25');
 await page.locator('#csvInput').fill('date,model,input_tokens,output_tokens,cost_eur\n2026-12-02,wrong-fixture,10,5,90');await expect(page.locator('#csvMsg')).toContainText('USD');await expect(page.locator('#statGrid')).toContainText('$3.25');await expect(page.locator('#dataTable')).not.toContainText('wrong-fixture');
 await page.locator('#csvInput').fill('date,model,input_tokens,output_tokens,cost_usd\n2026-12-02,wrong-fixture,10,5,"$1$2"');await expect(page.locator('#csvMsg')).toContainText('valid cost');await expect(page.locator('#statGrid')).toContainText('$3.25');
 await page.locator('#csvInput').fill('date,model,input_tokens,output_tokens,cost_usd\n2026-12-02,recovered-fixture,10,5,1.25');await expect(page.locator('#statGrid')).toContainText('$1.25');await expect(page.locator('#dataTable')).toContainText('recovered-fixture');
});
test('CSV parser cannot splice misplaced quotes or carriage return into a numeric value',async({page})=>{
 for(const csv of ['model,input_tokens,cost_usd\nfixture,1"2",3','model,input_tokens,cost_usd\nfixture,10,"1"2','model,input_tokens,cost_usd\nfixture,10,1\r2']){
  const r=await analyze(page,csv);expect(r.status).toBe('error');expect(r.result).toBeNull();
 }
 const r=await analyze(page,'model,input_tokens,cost_usd\r\n"fixture\r\nmodel",10,"$1,234.50"\r\n');
 expect(r.status).toBe('complete');expect(r.result.used_records).toBe(1);expect(r.result.total_cost_usd).toBe(1234.5);
});
