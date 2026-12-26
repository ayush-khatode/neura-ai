// Served entirely from memory. A reserved .invalid host prevents accidental traffic.
export const catalogUrl = 'https://catalog.neura.invalid/'
export const catalogHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Switchboard • Keyboard finder</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
*{box-sizing:border-box}body{margin:0;font:15px/1.45 system-ui,sans-serif;color:#1d2439;background:#f6f6fa}
header{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #dddfe9;padding:18px 5%;background:white}
header strong{font-size:20px;letter-spacing:-.6px}header span{font-size:13px;color:#59627a}
main{width:min(90%,1050px);margin:36px auto}h1{font-size:34px;letter-spacing:-1.2px;margin:0 0 20px}
form{display:flex;align-items:end;flex-wrap:wrap;gap:15px}
label{display:grid;gap:6px;flex:1 1 165px;font-size:13px;font-weight:600}label:first-child{flex:3 1 250px}
input,button{border:1px solid #d2d6e1;border-radius:10px;font:inherit;font-size:15px;padding:11px 16px;min-width:0;width:100%;background:white;color:inherit}
button{background:#3530aa;border-color:transparent;color:white;cursor:pointer;width:auto;font-weight:600}
button:disabled{opacity:.45;cursor:default}button:enabled:hover{background:#282484}
section{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:24px 0 14px}
h2{font-size:19px;letter-spacing:-.4px}article{overflow:auto;border:1px solid #dedfea;border-radius:14px;background:white}
table{border-collapse:collapse;width:100%;text-align:left}td,th{padding:13px 19px;white-space:nowrap}
tr+tr,tbody tr{border-top:1px solid #e7e9ef}thead{color:#525b70;background:#eeeef8;font-size:13px}
p{color:#5b6276}
</style></head>
<body>
<header><strong>Switchboard</strong><span>Local demo · Synthetic products</span></header>
<main><h1>Find a keyboard</h1>
<form id="finder">
<label>Search keyboards<input type="search" id="query" placeholder="Try mechanical keyboards"></label>
<label>Maximum price (INR)<input type="text" inputmode="numeric" id="limit" pattern="[0-9]+" placeholder="5000"></label>
<button>Search</button></form>
<section><h2 id="summary" aria-live="polite"></h2><button id="compare">Compare top three</button></section>
<article><table id="results"></table></article>
<p id="detail">Search by model, keyboard type or connection. Results are sorted by price.</p></main>
<script>
const products = [
 ['Lilt 68',1790,'Membrane','65%','Bluetooth'],
 ['Pico 61',2490,'Mechanical','60%','USB-C'],
 ['Arc 75',3290,'Mechanical','75%','USB-C'],
 ['Dune 87',4490,'Mechanical','TKL','Bluetooth'],
 ['Fern 98',5790,'Mechanical','96%','Wireless'],
 ['Aster 104',6190,'Mechanical','Full','USB-C']
]
const form=document.getElementById('finder'), compare=document.getElementById('compare')
const summary=document.getElementById('summary'), results=document.getElementById('results')
const columns=['Model','Price','Type','Layout','Connection']
let matches=products
function render(compareMode){
  const rows=matches.map(([name,price,...specs])=>[name,'₹'+price.toLocaleString('en-IN'),...specs])
  summary.textContent=compareMode?'Comparing three keyboards':matches.length+' keyboards found'
  compare.textContent=compareMode?'Show results':'Compare top three'
  compare.disabled=matches.length<3
  results.replaceChildren()
  const heading=results.createTHead().insertRow(), body=results.createTBody()
  const titles=compareMode?['Feature',...rows.slice(0,3).map(row=>row[0])]:columns
  for(const label of titles){
    const cell=document.createElement('th'); cell.textContent=label; heading.append(cell)
  }
  const data=compareMode?columns.slice(1).map((name,i)=>[name,...rows.slice(0,3).map(row=>row[i+1])]):rows
  for(const row of data){
    const line=body.insertRow()
    for(const value of row)line.insertCell().textContent=value
  }
}
form.addEventListener('submit',event=>{
  event.preventDefault()
  const terms=document.getElementById('query').value.toLowerCase().trim().split(/\\s+/).filter(term=>!/^keyboards?$/.test(term))
  const limit=document.getElementById('limit').value
  matches=products.filter(row=>(!limit || row[1]<=Number(limit)) && terms.every(term=>row.join(' ').toLowerCase().includes(term)))
  render(false)
})
compare.addEventListener('click',()=>render(compare.textContent==='Compare top three'))
render(false)
</script></body></html>`
