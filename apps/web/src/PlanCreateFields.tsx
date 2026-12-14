import type {ParsedTodo} from './api';
import {api} from './api';
import {useState} from 'react';
import {WindowCategoryPicker} from './Social';
import {ClassificationFields} from './PlanFields';
import {DateTimeField} from './DateTimeField';
import {RepeatFields} from './RepeatFields';
import {GlassChoices} from './GlassChoices';
import {FieldHint} from './FieldHint';
import {PlanEntityFields,type EntityContext} from './PlanEntities';
import {NativeSelect} from './NativeSelect';
import {CreationGroup} from './CreationGroup';
import {reminderFireText,REMINDER_CHOICES,REMINDER_COUNT_CHOICES,reminderChoiceValue,reminderChoiceLead,leadLabel,taskReminderCount} from './reminderCore';
import {Sparkles} from 'lucide-react';

/** 让 AI 一次性整理整条日程：标题、开始/截止、分类、清单、优先级、标签等 */
function AiDeadlineFill({value,onChange}:{value:ParsedTodo;onChange:(patch:Partial<ParsedTodo>)=>void}){
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const run=async()=>{
  const text=`${value.title} ${value.description||''}`.trim();
  if(!text){setMessage('先填写标题，再让 AI 识别整理');return;}
  setBusy(true);setMessage('');
  try{
   const result=await api.parseCapture(text);
   // 服务端 AI 不可用时返回的 manual 兜底草稿里是「当前时间」，不能拿来覆盖截止时间。
   if(result.mode!=='ai'){setMessage('AI 暂不可用，未修改内容；可手动填写或稍后重试');return;}
   const plan=result.drafts.find(draft=>draft.kind==='plan')||result.drafts[0];
   if(!plan){setMessage('AI 没有识别到内容，可手动填写');return;}
   const patch:Partial<ParsedTodo>={};
   if(plan.content)patch.title=plan.content;
   if(plan.date)patch.dueDate=plan.date;
   if(plan.time)patch.dueTime=plan.time;
   if(plan.startDate)patch.startDate=plan.startDate;
   if(plan.startTime)patch.startTime=plan.startTime;
   // 只给一个时间点时视为「点事件」，开始/截止对齐，避免残留旧的当前时间
   if(!patch.dueDate&&patch.startDate){patch.dueDate=patch.startDate;patch.dueTime=patch.startTime||'';}
   if(!patch.startDate&&patch.dueDate){patch.startDate=patch.dueDate;patch.startTime=patch.dueTime||'';}
   if(plan.category!==undefined)patch.category=plan.category;
   if(plan.list)patch.list=plan.list;
   if(plan.priority)patch.priority=plan.priority;
   if(plan.tags?.length)patch.tags=plan.tags;
   if(plan.description)patch.description=plan.description;
   if(plan.important!==undefined)patch.important=plan.important;
   if(plan.urgent!==undefined)patch.urgent=plan.urgent;
   if(plan.repeat&&plan.repeat.type!=='none')patch.repeat=plan.repeat;
   if(plan.checkinEnabled)patch.checkinEnabled=true;
   if(plan.windowId)patch.windowId=plan.windowId;
   onChange(patch);
   const parts=[patch.title&&`标题「${patch.title}」`,patch.dueDate&&`截止 ${patch.dueDate}${patch.dueTime?' '+patch.dueTime:''}`,patch.startDate&&`开始 ${patch.startDate}${patch.startTime?' '+patch.startTime:''}`,patch.category&&`分类 ${patch.category}`,patch.list&&`清单 ${patch.list}`,patch.tags?.length&&`${patch.tags.length} 个标签`].filter(Boolean);
   setMessage(parts.length?`已识别整理：${parts.join(' · ')}`:'AI 未找到可整理的信息');
  }catch{setMessage('AI 暂不可用，请手动填写');}
  finally{setBusy(false);}
 };
 return <div className="plan-ai-deadline"><button type="button" className="quiet-button" disabled={busy} onClick={()=>void run()}>{busy?'AI 识别中…':'AI 识别整理'}</button>{message&&<small role="status">{message}</small>}</div>;
}

export function PlanCreateFields({value,onChange,context,compact=false,draftId='plan'}:{value:ParsedTodo;onChange:(patch:Partial<ParsedTodo>)=>void;context:EntityContext;compact?:boolean;draftId?:string}){
 const wrap=(id:string,title:string,summary:string,children:React.ReactNode)=>compact?<CreationGroup id={id} draftId={draftId} title={title} summary={summary} defaultOpen={id==='classification'||id==='repeat'}>{children}</CreationGroup>:children;
 return <>
 <label className="field"><span>标题</span><input aria-label="标题" data-create-field="content" value={value.title} onChange={e=>onChange({title:e.target.value})}/><FieldHint path="todos.0.title" value={value.title}/></label>
 <div className={compact ? "creation-time-pair" : "plan-edit-time-pair"}>
 <div data-create-field="startDate"><DateTimeField label="开始时间" date={value.startDate||''} time={value.startTime||''} onChange={(startDate,startTime)=>onChange({startDate,startTime})}/>{!value.dueDate&&value.startDate&&<small className="plan-filter-help">设置截止时间后显示持续区间。</small>}</div>
 <div data-create-field="date"><DateTimeField label="截止时间" date={value.dueDate} time={value.dueTime} onChange={(dueDate,dueTime)=>onChange({dueDate,dueTime})}/><AiDeadlineFill value={value} onChange={onChange}/>{value.dueDate?(value.reminderLead===-1?<small className="plan-filter-help">此日程已设为不提醒，到点不弹提醒。</small>:<small className="plan-filter-help plan-reminder-hint">{reminderFireText(value.dueDate,value.dueTime,value.reminderLead??undefined,value.reminderCount)||`未设置时间，按当天 09:00 ${leadLabel(value.reminderLead??undefined)}提醒`}</small>):<small className="plan-filter-help">未设置截止，创建后放入未安排{value.repeat&&value.repeat.type!=='none'?'；补齐首次截止后启用重复规则':''}。</small>}</div>
 </div>
 <div className="plan-reminder-row">
  <div className="plan-choice-field" data-create-field="reminder"><span>到点提醒</span><NativeSelect label="到点提醒" value={reminderChoiceValue(value.reminderLead)} options={REMINDER_CHOICES} onChange={choice=>onChange({reminderLead:reminderChoiceLead(choice)})}/></div>
  <div className="plan-choice-field" data-create-field="reminderCount"><span>提醒几次</span><NativeSelect label="提醒几次" value={String(taskReminderCount(value))} options={REMINDER_COUNT_CHOICES} onChange={choice=>onChange({reminderCount:Number(choice)})}/></div>
 </div>
 <WindowCategoryPicker value={{windowId:value.windowId,category:value.category}} onChange={({windowId,category})=>onChange({windowId,category})}/>
 {wrap('classification','分类与优先级',[value.windowId?`共享窗口`:(value.category?'已选类别':'待分类'),typeof value.important==='boolean'?(value.important?'重要':'不重要'):'',typeof value.urgent==='boolean'?(value.urgent?'紧急':'不紧急'):'',value.priority==='high'?'高优先级':value.priority==='low'?'低优先级':'中优先级',value.list].filter(Boolean).join(' · '),<><ClassificationFields start={false} hideCategory value={value} onChange={onChange}/><div className="plan-form-pair"><div className="plan-choice-field" data-create-field="priority"><span>优先级</span><GlassChoices label="优先级" value={value.priority||'medium'} options={[{value:'high',label:'高'},{value:'medium',label:'中'},{value:'low',label:'低'}]} onChange={priority=>onChange({priority})}/></div><label className="field"><span>清单</span><input aria-label="清单" data-create-field="list" value={value.list} onChange={e=>onChange({list:e.target.value})}/><FieldHint path="todos.0.list" value={value.list}/></label></div></>)}
 {wrap('repeat','重复与打卡',[value.repeat?(({daily:'每日',weekly:'每周',monthly:'每月',yearly:'每年',none:'不重复',after:'完成后重复',custom:'自定义'} as Record<string,string>)[value.repeat.type]||'重复'):'不重复',value.checkinEnabled?'加入打卡':''].filter(Boolean).join(' · '),<><div data-create-field="repeat"><RepeatFields value={value.repeat||null} onChange={repeat=>onChange({repeat})} checkinEnabled={value.checkinEnabled??false} onCheckinChange={checkinEnabled=>onChange({checkinEnabled})}/></div></>)}
 {wrap('entities','人物地点',[value.description?'有补充说明':'',value.entities?.length?`${value.entities.length}个关联`:''].filter(Boolean).join(' · '),<><label className="field"><span>详情描述</span><textarea aria-label="详情描述" data-create-field="description" rows={3} value={value.description||''} onChange={e=>onChange({description:e.target.value})} placeholder="补充说明（可选）"/><FieldHint path="todos.0.description" value={value.description||''}/></label><PlanEntityFields context={context as any} value={value.entities||[]} onChange={entities=>onChange({entities})}/></>)}
 </>;
}
