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

test('raw rate, scaled unit and counters cannot be observed total USD',async({page})=>{
 for(const header of ['cost_usd/1K','price USD/1M','cost (µUSD)','cost (μUSD)','total cost per request','unit_price_usd','cost_mUSD','total_requests']){
  const csv=header==='total_requests'?`model,${header}\nfixture,5`:`model,input_tokens,${header}\nfixture,2000,5`;
  const r=await analyze(page,csv);expect(r.status,header).toBe('error'); expect(r.result).toBeNull();
 }
 const manual=await analyze(page,'model,total_requests\nfixture,25',{cost:1});expect(manual.errors[0]).toMatchObject({code:'UNSUPPORTED_UNIT',record:null,column:1});
 const custom=await analyze(page,'model,provider_bill\nfixture,2.5',{cost:1});expect(custom.status).toBe('complete');expect(custom.result.total_cost_usd).toBe(2.5);
});
test('explicit total USD wins, and every declared ISO currency column is checked',async({page})=>{
 for(const csv of ['model,cost,total_cost_usd\nfixture,90,2.5','model,cost_eur,cost_usd\nfixture,90,2.5','model,total_requests,cost\nfixture,90,2.5']){
  const r=await analyze(page,csv);expect(r.status).toBe('complete');expect(r.result.total_cost_usd).toBe(2.5);
 }
 for(const header of ['Currency (ISO 4217)','billing_currency_iso_4217','ISO 4217 currency code']){
  const r=await analyze(page,`model,cost_usd,currency,${header}\nfixture,7,USD,EUR`);expect(r.status).toBe('error');expect(r.errors[0]).toMatchObject({code:'UNSUPPORTED_CURRENCY',record:1,column:3});
 }
});
test('nonzero decimal underflow and text-fractional tokens never become observed zero or whole tokens',async({page})=>{
 for(const raw of ['1e-400','-1e-400']){const r=await analyze(page,`model,cost_usd\nfixture,${raw}`);expect(r.errors[0]).toMatchObject({code:'INVALID_NUMBER',record:1,column:1});}
 for(const raw of ['1.00000000000000001','1e-400','9007199254740991.000001','1e99999999','2.500000000000001e1']){
  const r=await analyze(page,`model,input_tokens,cost_usd\nfixture,${raw},5`);expect(r.errors[0]).toMatchObject({code:'INVALID_NUMBER',record:1,column:1});
 }
 const r=await analyze(page,'model,input_tokens,output_tokens,cost_usd\nfixture,2.5e2,100.0000000,0\nfixture,3.000e1,0,-$1.25');
 expect(r.status).toBe('complete');expect(r.result.input_tokens).toBe(280);expect(r.result.output_tokens).toBe(100);expect(r.result.total_cost_usd).toBe(-1.25);
});
test('previous ledger is labeled while newer input parses; delayed file callback cannot overwrite it',async({page})=>{
 await page.locator('#csvInput').fill(original);await expect(page.locator('#statGrid')).toContainText('$3.25');
 await page.evaluate(()=>{const originalRead=FileReader.prototype.readAsText;FileReader.prototype.readAsText=function(...args){const cb=this.onload;this.onload=e=>{window.deliverOld=()=>cb.call(this,e);};return originalRead.apply(this,args);};});
 await page.locator('#csvFile').setInputFiles({name:'synthetic-old.csv',mimeType:'text/csv',buffer:Buffer.from('model,cost_usd\nOlder,17')});
 await page.waitForFunction(()=>typeof window.deliverOld==='function');
 await page.locator('#csvInput').evaluate(el=>el.addEventListener('input',()=>queueMicrotask(()=>window.deliverOld()),{once:true}));
 await page.locator('#csvInput').fill('model,cost_usd\nNewer,2.50');
 await expect(page.locator('#dataTable')).toContainText('Newer');await expect(page.locator('#statGrid')).toContainText('$2.50');
 await expect(page.locator('#csvInput')).toHaveValue('model,cost_usd\nNewer,2.50');await expect(page.locator('#exportBtn')).not.toContainText('previous');
});
test('invalid rate input cannot replace prior ledger and pending older paste cannot override a newer file',async({page})=>{
 await page.locator('#csvInput').fill(original);await expect(page.locator('#statGrid')).toContainText('$3.25');
 await page.locator('#csvInput').fill('model,input_tokens,cost_usd/1K\nWrong,2,90');await expect(page.locator('#csvMsg')).toContainText('rate or scaled unit');await expect(page.locator('#statGrid')).toContainText('$3.25');await expect(page.locator('#exportBtn')).toContainText('previous');
 await page.locator('#csvInput').fill('model,cost_usd\nOlderPaste,99');
 await page.locator('#csvFile').setInputFiles({name:'synthetic-new.csv',mimeType:'text/csv',buffer:Buffer.from('model,cost_usd\nNewFile,4.50')});
 await expect(page.locator('#dataTable')).toContainText('NewFile');await page.waitForTimeout(350);await expect(page.locator('#csvInput')).toHaveValue('model,cost_usd\nNewFile,4.50');await expect(page.locator('#statGrid')).toContainText('$4.50');
});

test('component cost columns are not token counts or whole observed totals',async({page})=>{
 const both=await analyze(page,'model,input_cost_usd,total_cost_usd\nfixture,90,2.5');expect(both.status).toBe('complete');expect(both.result.total_cost_usd).toBe(2.5);expect(both.result.input_tokens).toBe(0);
 const component=await analyze(page,'model,input_cost_usd,output_cost_usd\nfixture,2,3');expect(component.status).toBe('error');expect(component.result).toBeNull();
 const counters=await analyze(page,'model,input_requests,output_calls,total_cost_usd\nfixture,9,8,2');expect(counters.status).toBe('complete');expect(counters.result.input_tokens).toBe(0);expect(counters.result.output_tokens).toBe(0);
});

test('legitimate tiny observed charges and credits do not round to true zero in display or actual CSV',async({page})=>{
 await page.locator('#csvInput').fill('model,cost_usd\nTiny,0.000001\nCredit,-0.0000001\nZero,0');
 await expect(page.locator('#dataTable')).toContainText('Tiny');await expect(page.locator('#statGrid')).toContainText('<$0.01');
 await expect(page.locator('#dataTable')).toContainText('−<$0.01');
 const dl=page.waitForEvent('download');await page.locator('#exportBtn').click();const artifact=await dl;const {readFile}=await import('node:fs/promises');const csv=await readFile(await artifact.path(),'utf8');
 const rows=Object.fromEntries(csv.trim().split(/\r?\n/).slice(1).map(line=>{const c=line.split(',');return [c[0],c.slice(-2)];}));
 expect(Number(rows.Tiny[0])).toBe(0.000001);expect(Number(rows.Credit[0])).toBe(-0.0000001);expect(rows.Zero).toEqual(['0.0000','observed']);expect(Number(rows.TOTAL[0])).toBeCloseTo(0.0000009,12);expect(rows.Tiny[1]).toBe('observed');expect(rows.Credit[1]).toBe('observed');
});
