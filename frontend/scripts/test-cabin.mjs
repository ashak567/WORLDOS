import assert from 'node:assert/strict'
import {chromium} from 'playwright'
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
try {
 const page=await browser.newPage({viewport:{width:1100,height:660}})
 page.setDefaultTimeout(25000)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.goto('http://127.0.0.1:5179/cabin.html')
 assert.equal(await page.locator('aside').isVisible(),false)
 assert.equal((await page.locator('video').boundingBox()).width,1100)
 await page.click('footer .action')
 await page.waitForSelector('canvas:visible')
 for(const [name,count,id] of [['Business',80,'20D'],['First',26,'13F'],['Economy',180,'16A']]){
  await page.getByRole('button',{name,exact:true}).click()
  assert.equal(await page.locator('[data-seat]').count(),count)
  await page.click('[data-seat="'+id+'"]')
  assert.ok((await page.locator('#mode').textContent()).includes(id))
 }
 await page.click('#fly')
 assert.equal(await page.locator('aside').isVisible(),false)
 await page.click('footer .action')
 assert.equal(await page.locator('[data-seat]').count(),180)
 for(const id of ['16A','30F','1C']){
  if(id==='30F')await page.setViewportSize({width:390,height:840})
  await page.locator('[data-seat="'+id+'"]').click()
  assert.ok((await page.locator('#mode').textContent()).includes(id))
 }
 await page.route('**/cabin/*',route=>{
  const key=route.request().url().split('/').pop()
  const data={search:[{id:'off_fixture',airline:'Fixture Air',departure:'2027-02-01',currency:'USD',price:'30'}],seats:{currency:'USD',totals:{'1C':'34.50'}},'test-order':{test_order:'TEST_ONLY'}}
  return data[key]?route.fulfill({json:data[key],headers:{'Access-Control-Allow-Origin':'*'}}):route.continue()
 })
 await page.click('#test')
 for(const [name,value] of Object.entries({origin:'BLR',destination:'DEL',departure:'2027-02-01'}))await page.fill('[name='+name+']',value)
 await page.click('form button')
 await page.getByText(/Fixture Air/).click()
 await page.getByText(/Place test order/).click()
 await page.getByText(/Sandbox order TEST_ONLY/).waitFor()
 assert.deepEqual(errors,[])
 console.log('Passed intro, 180 map buttons, mobile, seat switching and fixture booking')
}finally{await browser.close()}
