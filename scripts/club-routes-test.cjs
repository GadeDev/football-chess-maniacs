const assert=require('node:assert/strict')
const js=require('node:fs').readFileSync('public/new/club-120.js','utf8')
new Function('assert','Math',js.split('/*ENGINE-END*/')[0]+`
let activeShape=null
for(const team of ['home','away']){
  const nine=formationPieces(team).filter(p=>p.team===team).slice(0,9)
  nine.forEach(p=>p.row=team==='home'?5:28)
  const check=(row,prev,pieces=nine)=>detectPassiveTactics(pieces,{row,col:11},[],prev)
  const one=check(17),two=check(17,one.streak),three=check(17,two.streak)
  assert.deepEqual(one.teams,[])
  assert.deepEqual(two.teams,[])
  assert.deepEqual(three.teams,[team])
  assert.equal(check(nine[0].row,three.streak).streak[team],0)
  assert.equal(check(17,three.streak,nine.slice(1)).streak[team],0)
}
let multi=0,through=0
for(const id of MANAGER_IDS){
  startComMatch(id,id)
  let board=freshBoard('home')
  for(let i=0;i<100;i++){
    const orders=['home','away'].flatMap(t=>generateAIOrders(board,t))
    const seq=orders.filter(o=>['pass','throughPass'].includes(o.type))
    if(seq.length>1)multi++
    for(const o of seq){
      const p=board.pieces.find(p=>p.id===o.pieceId)
      if(o.type==='pass'){
        assert.ok(hexDistance(p,o.target)<=accuratePassRange(p))
      }else{
        through++
        assert.equal(o,seq.at(-1))
        assert.ok(hexDistance(p,o.target)<=throughRange(p))
        assert.ok(!board.pieces.some(q=>hexDistance(q,o.target)===0))
        const runner=orders.find(m=>m.type==='move'&&m.target===o.target)
        const q=board.pieces.find(q=>q.id===runner.pieceId)
        assert.equal(q.team,p.team)
        assert.ok(hexDistance(q,o.target)<=getMovementRange(q,false))
      }
    }
    const result=processTurn(board,orders)
    board=result.events.some(e=>e.type==='SHOOT')?freshBoard(i%2?'away':'home'):result.board
  }
}
assert.ok(multi>0&&through>0)
console.log({multi,through})
`)(assert,Object.assign(Object.create(Math),{random:(()=>{let n=7;return ()=>((n=Math.imul(n,1664525)+1013904223>>>0)/4294967296)})()}))
