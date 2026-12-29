
let type='daily_activity',seq=0
const size=100
export default {
  id:'data',title:'数据',
  init(root){
    on(root,'click','[data-seg]',(e,b)=>{type=b.dataset.seg;this.load(root)})
    on(root,'click','[data-page]',(e,b)=>this.load(root,Number(b.dataset.page)))
  },
  async load(root,page=0){
    const set=SETS[type],id=++seq
    const res=await get(set.path)
    if(!root.isConnected||seq!==id)return
    const all=res.data??[],rows=all.slice().reverse().slice(page*size,(page+1)*size)
    root.innerHTML=String(html`
      <section class="card">
        <div class="card-head"><div class="seg-scroll">${seg(Object.entries(SETS).map(([k,v])=>[k,v.label]),type,'data-seg','数据类型')}</div></div>
        ${rows.length?html`
          <div class="card-head"><p>共 ${num(all.length)} 条 · 第 ${page+1} / ${Math.ceil(all.length/size)} 页</p>
          <div class="actions">
            ${page?html`<button class="btn btn-sm" data-page="${page-1}">上一页</button>`:''}
            ${(page+1)*size<all.length?html`<button class="btn btn-sm" data-page="${page+1}">下一页</button>`:''}
          </div></div>
          <div class="table-wrap"><table class="table"><thead><tr>${set.cols.map(c=>html`<th class="${c[3]??''}">${c[1]}</th>`)}</tr></thead>
          <tbody>${rows.map(row=>html`<tr>${set.cols.map(([key,,fmt,align])=>html`<td class="${align??''}">${fmt?fmt(row[key]):row[key]??'—'}</td>`)}</tr>`)}</tbody>
          </table></div>`:empty(res.ok?'这段时间没有记录':'读取失败',res.ok?'可更换日期或在 App 中确认上传。':res.error)}
      </section>`)
    root.querySelector('[aria-pressed=true]')?.scrollIntoView({inline:'nearest',block:'nearest'})
  }
}
