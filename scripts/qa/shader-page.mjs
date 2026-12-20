// An inert document served by Vite allows local module imports and the
// dev socket without starting the editor or opening a saved project.
export async function shaderPage(browser){
  const page=await browser.newPage(),errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text())})
  await page.route('**/favicon.ico',route=>route.fulfill({status:204}))
  await page.goto(new URL('src/studio/preview-pipelines.js',process.env.HUMANOIT_URL||'http://127.0.0.1:5848/').href)
  return {page,errors}
}
