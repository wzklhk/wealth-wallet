export function workspaces() {
  return ['recent','custom'].map((period,i)=>({
    id:'000'+i, name:i?'固定':'滚动', description:i?'=1+2':'金融💰'.repeat(12000),
    schema_version:1,created_at:'2025-01-01T00:00:00.000Z',updated_at:'2025-01-01T00:00:00.000Z',
    query:{ledgerIds:[1],accountId:1,accountType:'',ledgerType:'',currency:'CNY',granularity:'week',
      period,...(i ? {start:'2025-01-01',day:'2025-04-05'} : {recent:{count:12,unit:'months'}})},
    workspace:{layout:3,charts:[
      {id:3,type:'bar',title:'净值',metric:'balance',showLegend:false,dimension:'ledger',indicators:['net_worth']},
      {id:1,type:'line',title:'收入',metric:'cash',showLegend:true,dimension:'account',indicators:['recorded_income'],
        seriesStyles:{'indicator:recorded_income':{symbolMode:'auto',symbol:'diamond',symbolSize:8,color:'#10B981',
          lineWidth:3,lineType:'dashed',smooth:true,showLabel:true},'ledger:1':{symbolMode:'none'},'account:1':{lineWidth:5}}},
    ]},
  }))
}
