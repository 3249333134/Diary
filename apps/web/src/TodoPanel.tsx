import {matchingDates,nearestSearchDate,mergeSearchRows,searchTaskKey} from './searchViews';
import {useGlobalSearch,SearchDiaryHits,PlanSearchBox,useWideSearch} from './GlobalSearch';
import {rowSpan} from './calendarIntervals';
import {calendarTimeConflict} from './calendarPreview';
import type {CreationDraft} from './creationDraft';
import {PlanCreateFields} from './PlanCreateFields';
import {validationMessage} from '@diary/contracts';
import {FieldHint} from './FieldHint';
import {GlassDialog} from './GlassUI';
import { usePlanCategories, AddPlanCategory, categoryStyle } from './PlanCategories';
import type { PlanToolAction, PlanNavigationState, PlanLayout } from './PlanNavigation';
import { PlanEntityFields, PlanEntitySummary, type EntityContext } from './PlanEntities';
import {useSocial,SharedScope,SharedWindowDialog,editableWindows} from './Social';
import { GlassSelect } from './GlassSelect';
import { getReminderLeadMinutes, reminderFireText, setReminderLeadMinutes, LEAD_PRESETS, REMINDER_CHOICES, REMINDER_COUNT_CHOICES, reminderChoiceValue, reminderChoiceLead, taskReminderCount } from './reminderCore';
import { NativeSelect } from './NativeSelect';
import { fireTestReminder, reminderDiagnostics, type ReminderDiagnostics } from './mobileBridge';
import { GlassChoices } from './GlassChoices';
import { PlanActionDock } from './PlanActionDock';
import { urgency, urgencyStyle } from './planUrgency';
import { useGlassConfirm } from './GlassConfirm';
import { useCallback, useEffect, useLayoutEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ListTodo, Plus, Trash2, X, Clock, Calendar, Check, Pencil, RotateCcw, Link2, CheckCircle2, Sparkles, Flag, ChevronDown, Flame, Loader2 } from 'lucide-react';
import type { RecordRef, Todo,SharedWindow,DiaryResponse } from '@diary/contracts';
import { api, type ActionRow, type ActionInput, type ParsedTodo } from './api';
import { planClock, matchesPlan, planState, planDueTime, type PlanFilter } from './planFilters';
import { ClassificationFields, QUADRANTS, quadrant, type Classification } from './PlanFields';
import { PlanBoard } from './PlanBoard';
import { PlanWindows } from './PlanWindows';
import { GlassSegments } from './GlassSegments';
import { SharedPlanBadge } from './SharedPlanBadge';
import { PlanViews } from './PlanViews';
import type { PlanView } from './api';
import './plan-board.css';
import './plan-windows.css';
import { PlanCompletion } from './PlanCompletion';
import { DateTimeField } from './DateTimeField';
import { RepeatFields } from './RepeatFields';
import { PlanToolbar } from './PlanToolbar';
import { PlanCalendar, calendarRange, shiftDate } from './PlanCalendar';
import type { CaptureDraft } from '@diary/contracts';
import { taskReceipt, type Receipt } from './receipts';
import './todos.css';
import {useWorkspaceState} from './workspaceState';
const today = () => planClock().date;
/** 创建时间统一显示为「2026-10-30 13:20」 */
const createdAtLabel = (value?: string) => {
  if (!value) return '';
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
};

const PRIORITY_LABEL: Record<string, string> = { high: '高', medium: '中', low: '低' };
const PRIORITY_COLOR: Record<string, string> = { high: '#bd3d4c', medium: '#b8860b', low: '#6b7280' };
const STATUS_LABEL: Record<string, string> = { todo: '待开始', doing: '进行中', done: '已完成', cancelled: '已取消' };

function TodoStats({ rows, filter, onFilter }: { rows: ActionRow[]; filter: PlanFilter; onFilter: (f: PlanFilter) => void }) {
  return <div className="todo-stats">{([['all','全部'],['overdue','逾期'],['today','今日'],['upcoming','即将开始'],['done','已完成']] as const).map(([key,label]) => { const count=rows.filter(r=>matchesPlan(r.task,key,undefined,r.span)).length;const Icon=key==='all'?ListTodo:key==='overdue'?Flag:key==='today'?Calendar:key==='upcoming'?Clock:CheckCircle2;return <button key={key} className={`todo-stat-chip ${key} ${filter === key ? 'active' : ''}`} aria-label={`${label} ${count} 项`} title={label} aria-pressed={filter === key} onClick={() => onFilter(key)}><Icon className="compact-stat-icon" size={16}/><strong>{count}</strong><span>{label}</span></button>;})}</div>;
}

function PlanDialog({ children, busy, onClose, label = "计划编辑", taskForm = false }: { children: ReactNode; busy: boolean; onClose: () => void; label?: string; taskForm?: boolean }) {
  return <GlassDialog className={taskForm?'plan-edit-dialog plan-task-dialog':'plan-edit-dialog'} label={label} busy={busy} onClose={onClose}>{children}</GlassDialog>;
}

/** 优先级标签 */
function PriorityBadge({ priority }: { priority: string }) {
  return (
    <span className="todo-priority" style={{ color: PRIORITY_COLOR[priority] || '#6b7280', borderColor: PRIORITY_COLOR[priority] || '#6b7280' }}>
      <Flag size={11} />{PRIORITY_LABEL[priority] || priority}
    </span>
  );
}

/** 单个计划卡片 */
function TodoItem({ row, busy, onCheck, onEdit, onDelete, onStatus, onOpenSource, onOpenCompletion, onMove, handle }: {
  handle?: ReactNode; onMove: (row: ActionRow, patch: Classification) => void;
  row: ActionRow; busy: boolean;
  onCheck: (row: ActionRow) => void;
  onEdit: (row: ActionRow) => void;
  onDelete: (row: ActionRow) => void;
  onStatus: (row: ActionRow, status: 'todo' | 'doing' | 'done' | 'cancelled') => void;
  onOpenSource: (ref: RecordRef) => void;
  onOpenCompletion: (row: ActionRow) => void;
}) {
  const due = row.task.dueDate || row.task.plannedDate || '';
  const dueTime = row.task.dueDate ? row.task.dueTime : row.task.time;
  const dueDisplay=due?(due.slice(0,4)===planClock().date.slice(0,4)?due.slice(5):due)+(dueTime?' '+dueTime:''):'未安排日期';
  const dueLabel=due?'截止 '+due+(dueTime?' '+dueTime:''):'未安排日期';
  const overdue = matchesPlan(row.task, 'overdue');
  const status = row.task.done ? 'done' : row.task.status || 'todo';
  const {data}=useSocial();
  const [expanded,setExpanded]=useWorkspaceState(data.profile.code,`plan.expanded.${row.windowId||'private'}:${row.date}:${row.task.id}`,false);
  const detailsId = useId();
  const state = planState(row.task),span=rowSpan(row);
  const {categories}=usePlanCategories();
  const category=categories.find(c=>c.id===row.task.category);
  const categoryLabel = row.windowName?`共享 · ${row.windowName}`:category?.name || (row.task.category ? '自定义类别' : '待分类');
  return (
    <li
      key={`${row.date}:${row.task.id}`}
      style={urgencyStyle(row.task)}
      data-urgency={urgency(row.task)?.id || 'unclassified'}
      data-record-id={row.task.id}
      data-plan-id={row.task.id}
      data-shared={!!row.windowId||undefined}
      data-expanded={expanded}
      className={['plan-card', `state-${planState(row.task)}`,
        `quadrant-${quadrant(row.task)}`,
        row.task.done || row.task.status === 'done' ? 'todo-done' : '',
        overdue ? 'todo-overdue' : '',
      ].filter(Boolean).join(' ')}
    >
      <label className="todo-check">
        <input
          type="checkbox"
          checked={row.task.done || row.task.status === 'done'}
          disabled={busy||row.readOnly}
          aria-label={`完成：${row.task.title}`}
          onChange={() => onCheck(row)}
        />
      </label>

      <button type="button" className="plan-card-summary" title={row.task.title} aria-label={'编辑计划：'+row.task.title} aria-describedby={detailsId+'-summary'} onClick={()=>onEdit(row)}>
        <span className="plan-summary-heading"><strong className="todo-title">{span&&<span className="plan-duration-badge">持续</span>}{row.task.title}</strong></span>
        <span className="plan-summary-meta" id={detailsId+'-summary'}>{row.windowId?<SharedPlanBadge name={row.windowName}/>:<span className="plan-category-label">{categoryLabel}</span>}<span className="plan-urgency-label"><i aria-hidden="true"/>{urgency(row.task)?.label || '象限待分类'}</span><span className="plan-summary-due" title={dueLabel}><Calendar size={12} aria-hidden="true"/><span className="plan-due-label" aria-hidden="true">{dueDisplay}</span><span className="sr-only">{dueLabel}</span></span>{(row.task.seriesId||row.task.recurrenceAnchor)&&row.task.checkinEnabled!==false&&(row.task.checkinEnabled===true||!!row.task.checkins)&&<span className="plan-checkin-badge" title={`重复日程已打卡 ${row.task.checkins} 次`}><Flame size={12}/>{row.task.checkins}</span>}{state!=='neutral'&&<strong className={'plan-state-badge badge-'+state}>{({done:'已完成',overdue:'已超期',soon:'即将到期',neutral:''})[state]}</strong>}</span>
      </button>
      {!handle&&<button type="button" className="plan-detail-toggle" aria-label={(expanded?'收起':'展开')+'任务信息：'+row.task.title} aria-expanded={expanded} aria-controls={detailsId} onClick={()=>setExpanded(v=>!v)}><ChevronDown size={18}/></button>}
      {expanded&&<div id={detailsId} className="todo-copy plan-card-details">
        <div className="plan-detail-classification"><PriorityBadge priority={row.task.priority}/><span>{urgency(row.task)?.label || '象限待分类'}</span><span>{STATUS_LABEL[status]}</span></div>
        {row.task.description && <p className="todo-desc">{row.task.description}</p>}

        <PlanEntitySummary value={row.task.entities || []}/>
        <p className="plan-start">原定开始：{row.task.startDate ? `${row.task.startDate} ${row.task.startTime || '未设置时间'}` : '未设置'}</p>
        {createdAtLabel(row.task.createdAt) && <p className="plan-start">创建时间：{createdAtLabel(row.task.createdAt)}</p>}

        <div className="todo-meta">
          {row.task.list && <span className="todo-list-chip">{row.task.list}</span>}
          <span>{row.task.source ? '来自日记' : '自主创建'}</span>
        </div>

        {/* 子任务进度 */}
        {row.task.subtasks?.length > 0 && (
          <div className="todo-subtasks">
            {row.task.subtasks.filter(s => s.done).length}/{row.task.subtasks.length} 子任务
          </div>
        )}

        {/* 来源 / 完成事实 */}
        <div className="todo-actions" style={{ marginTop: 6 }}>
          {row.task.source && (
            <button className="todo-source-link" onClick={() => onOpenSource(row.task.source!)} title={`来源：${row.task.source.summary}`}>
              <Link2 size={12} />{row.sourceExists ? '查看来源' : '来源已删除'}
            </button>
          )}
          {row.task.completion && (
            <button className="todo-source-link" onClick={() => onOpenSource(row.task.completion!)} title={`完成事实：${row.task.completion.summary}`}>
              <CheckCircle2 size={12} />{row.completionExists ? '查看日记' : '完成记录已删除'}
            </button>
          )}
        </div>

        {/* 操作按钮：左侧次要操作，右侧主要操作（完成+删除） */}
        <div className="todo-actions">
          <div className="plan-actions-left">
            <div className="plan-move-menu"><GlassSelect action placeholder="移动到…" label={'移动到：'+row.task.title} disabled={busy||!!row.task.deletedAt} value={row.task.category||''} options={[...categories.map(c=>({value:c.id,label:c.name,group:'事项类别',color:c.color,selected:row.task.category===c.id})),...QUADRANTS.map(q=>({value:q.id,label:q.label,group:'四象限',selected:q.id===urgency(row.task)?.id,color:q.color}))]} onChange={id=>{const q=QUADRANTS.find(q=>q.id===id);onMove(row,q?{important:q.important,urgent:q.urgent}:{category:id});}}/></div>
            <GlassSelect label={'计划状态：'+row.task.title} value={status} disabled={busy||!!row.task.deletedAt} options={Object.entries(STATUS_LABEL).map(([value,label])=>({value,label,color:({todo:'#9296a3',doing:'#7856bd',done:'#258378',cancelled:'#a36b76'} as Record<string,string>)[value]}))} onChange={status=>onStatus(row,status as 'todo'|'doing'|'done'|'cancelled')}/>
            <button className="quiet-button" disabled={busy || row.readOnly || !!row.task.deletedAt} onClick={() => onEdit(row)}>
              <Pencil size={15} />编辑 / 改截止
            </button>
            {(row.task.done || row.task.deletedAt || row.restorePending) && (
              <button className="quiet-button" disabled={busy} onClick={() => onCheck(row)}>
                <RotateCcw size={15} />恢复
              </button>
            )}
          </div>
          <div className="plan-actions-right">
            {!row.task.done && !row.task.deletedAt && (
              <button className="quiet-button plan-primary-action" disabled={busy} onClick={() => onOpenCompletion(row)}>
                <Check size={15} />完成
              </button>
            )}
            <button className="quiet-button plan-delete-action" disabled={busy||row.readOnly||!!row.windowId&&row.role!=='owner'&&!!row.task.deletedAt} aria-label={`${row.task.deletedAt ? '永久删除' : '删除计划'}：${row.task.title}`} onClick={() => onDelete(row)}>
              <Trash2 size={15} />{row.task.deletedAt ? "永久删除" : "删除"}
            </button>
          </div>
        </div>

        {row.restorePending && <p role="status">{row.windowId?'对应完成事实待撤销，系统会自动重试；其他事实不受影响。':'恢复计划待重试，请点击“恢复”补全撤销；其他事实不受影响。'}</p>}
        {(row.completionPending || row.pendingRecord || row.pendingFact) && (
          <p role="status" style={{ color: 'var(--purple-ink)', fontSize: 12, marginTop: 4 }}>
            {row.windowId?'完成事实待同步，系统会自动重试并保留实际完成时间。':<>完成记录待恢复，将保留首次完成时间。<button className="quiet-button" onClick={() => onOpenCompletion(row)}>恢复保存</button></>}
          </p>
        )}
      </div>}

      {handle && <div className="plan-card-tools">{handle}</div>}
    </li>
  );
}

/** AI 识别预览模态框 */
function ParsePreviewModal({ text, parsed, busy, error, onConfirm, onEdit, onClose, entityContext }: {
  error: string;
  entityContext: EntityContext;
  text: string;
  parsed: ParsedTodo | null;
  busy: boolean;
  onConfirm: () => void;
  onEdit: (patch: Partial<ParsedTodo>) => void;
  onClose: () => void;
}) {
  if (!parsed) return null;
  return (
    <PlanDialog taskForm busy={busy} onClose={onClose}>
      <div className="todo-modal" onClick={e => e.stopPropagation()}>
        <div className="todo-modal-header">
          <h3><Sparkles size={18} style={{ color: 'var(--purple)' }} /> 新建计划</h3>
          <p>已自动提取属性，可直接修改后创建</p>
        </div>
        <div className="todo-modal-body">
          {error&&<p role="alert">{error}</p>}
          <PlanCreateFields value={parsed} onChange={onEdit} context={entityContext}/>
        </div>
        <PlanActionDock busy={busy} disabled={!parsed.title.trim()} onCancel={onClose} onConfirm={onConfirm} label="确认创建"/>
      </div>
    </PlanDialog>
  );
}

/** 修改安排模态框（完整属性） */
function EditModal({ row, busy, error, onSave, onClose, entityContext, onSeries,onCopy,onDelete,onInspect }: {
  error: string;
  onSeries:(task:Todo,stop:boolean)=>void;
  onCopy:(task:Todo,windowId:string,id:string)=>void;
  onDelete:()=>void;onInspect:()=>void;
  entityContext: EntityContext;
  row: ActionRow; busy: boolean;
  onSave: (task: Todo) => void;
  onClose: () => void;
}) {
  const {data}=useSocial();const [copyWindow,setCopyWindow]=useState(''),[copyId]=useState(()=>crypto.randomUUID());
  const permitted=!row.windowId||editableWindows(data.windows).some(w=>w.id===row.windowId);
  const [title, setTitle] = useState(row.task.title);
  const [description, setDescription] = useState(row.task.description || '');
  const [plannedDate, setPlannedDate] = useState(row.task.plannedDate || '');
  const [time, setTime] = useState(row.task.time || '');
  const [dueDate, setDueDate] = useState(row.task.dueDate || '');
  const [dueTime, setDueTime] = useState(row.task.dueTime || '');
  const [priority, setPriority] = useState(row.task.priority || 'medium');
  const [list, setList] = useState(row.task.list || '');
  const [tagsInput, setTagsInput] = useState((row.task.tags || []).join(', '));
  const [planEntities, setPlanEntities] = useState(row.task.entities || []);
  const [subtasks, setSubtasks] = useState(row.task.subtasks || []);
  const [repeat,setRepeat]=useState(row.task.repeat);
  const [checkinEnabled,setCheckinEnabled]=useState(row.task.checkinEnabled);
  const [scope,setScope]=useState('one');
  const [reminderLead,setReminderLead]=useState<number|null>(row.task.reminderLead??null);
  const [reminderCount,setReminderCount]=useState<number>(taskReminderCount(row.task));
  const [classification, setClassification] = useState<Classification>({category:row.task.category,important:row.task.important,urgent:row.task.urgent,startDate:row.task.startDate,startTime:row.task.startTime});

  const save = () => {
    const tags = tagsInput.split(/[,，]/).map(s => s.trim()).filter(Boolean);
    const updated: Todo = {
      ...row.task,
      ...classification,
      title: title.trim(),
      description,
      plannedDate,
      time,
      dueDate,
      dueTime,
      priority,
      list,
      tags,
      subtasks,
      entities: planEntities,
      repeat,
      checkinEnabled,
      reminderLead,
      reminderCount,
    };
    if(scope==='future')onSeries(updated,false);else onSave(updated);
  };

  const displayedSpan=rowSpan({...row,task:{...row.task,...classification,dueDate,dueTime}});
  const changed=title!==row.task.title||description!==(row.task.description||'')||dueDate!==(row.task.dueDate||'')||dueTime!==(row.task.dueTime||'')||reminderLead!==(row.task.reminderLead??null)||reminderCount!==taskReminderCount(row.task)||JSON.stringify(classification)!==JSON.stringify({category:row.task.category,important:row.task.important,urgent:row.task.urgent,startDate:row.task.startDate,startTime:row.task.startTime})||plannedDate!==(row.task.plannedDate||'')||time!==(row.task.time||'')||priority!==(row.task.priority||'medium')||list!==(row.task.list||'')||tagsInput!==(row.task.tags||[]).join(', ')||JSON.stringify(planEntities)!==JSON.stringify(row.task.entities||[])||JSON.stringify(subtasks)!==JSON.stringify(row.task.subtasks||[])||JSON.stringify(repeat)!==JSON.stringify(row.task.repeat)||checkinEnabled!==row.task.checkinEnabled;
  const addSubtask = () => setSubtasks([...subtasks, { id: crypto.randomUUID(), title: '', done: false }]);

  return (
    <PlanDialog taskForm busy={busy} onClose={onClose}>
      <div className="todo-modal todo-modal-large" onClick={e => e.stopPropagation()}>
        <div className="todo-modal-header">
          <h3>编辑计划</h3>
          {displayedSpan?<section className="plan-interval-summary" aria-label="持续任务起止时间"><span className="plan-duration-badge">持续任务</span><dl><div><dt>{displayedSpan.startKind==='planned'?'原定开始':displayedSpan.startKind==='created'?'创建（未设开始）':'期次起点（未设开始）'}</dt><dd>{displayedSpan.start.replace('T',' ')}</dd></div><span aria-hidden="true">→</span><div><dt>截止</dt><dd>{displayedSpan.end.replace('T',' ')}</dd></div></dl><button type="button" className="quiet-button" disabled={busy||changed} title={changed?'保存修改后可在日历查看':'在日历展开完整时间段，拖动两端修改'} onClick={onInspect}>{changed?'保存后查看时间段':'查看时间段'}</button></section>:<p>尚未设置完整时间段，可在下面补充开始和截止。</p>}
          <small>修改开始和截止后点击保存；创建时间保持不变。</small>
        </div>
        <div className="todo-modal-body">
          {error && <p role="alert">{error}</p>}
          {!permitted&&<p role="status">共享权限已变化，编辑内容保留，当前无法保存。</p>}
          <label className="field"><span>标题</span><input value={title} onChange={e => setTitle(e.target.value)} /><FieldHint path="todos.0.title" value={title}/></label>
          <label className="field"><span>详情描述</span><textarea rows={2} value={description} onChange={e => setDescription(e.target.value)} placeholder="补充说明" /><FieldHint path="todos.0.description" value={description}/></label>
          {createdAtLabel(row.task.createdAt) && <p className="plan-start">创建时间：{createdAtLabel(row.task.createdAt)}</p>}
          {row.windowId&&<p className="shared-task-label">共享窗口 · {row.windowName}</p>}
          <ClassificationFields hideCategory={!!row.windowId} value={classification} onChange={patch=>setClassification({...classification,...patch})} />
          {(plannedDate || time) && <details><summary>历史日期字段</summary><p>用于兼容旧计划；原定开始与截止分别在上方、下方设置。</p>
            <DateTimeField label="旧计划日期" date={plannedDate} time={time} onChange={(d,t)=>{setPlannedDate(d);setTime(t);}}/>
          </details>}
          <DateTimeField label="截止时间" date={dueDate} time={dueTime} onChange={(d,t)=>{setDueDate(d);setDueTime(t);}}/>
          {dueDate&&(reminderLead===-1?<small className="plan-filter-help">此日程已设为不提醒，到点不弹提醒。</small>:<small className="plan-filter-help plan-reminder-hint">{reminderFireText(dueDate,dueTime,reminderLead??undefined,reminderCount)}</small>)}
          <div className="plan-reminder-row">
            <div className="plan-choice-field" data-create-field="reminder"><span>到点提醒</span><NativeSelect label="到点提醒" value={reminderChoiceValue(reminderLead)} options={REMINDER_CHOICES} onChange={choice=>setReminderLead(reminderChoiceLead(choice))}/></div>
            <div className="plan-choice-field" data-create-field="reminderCount"><span>提醒几次</span><NativeSelect label="提醒几次" value={String(reminderCount)} options={REMINDER_COUNT_CHOICES} onChange={choice=>setReminderCount(Number(choice))}/></div>
          </div>
          {(row.task.seriesId||row.task.recurrenceAnchor)&&<GlassChoices label="修改范围" value={scope} options={[{value:'one',label:'仅这一期'},{value:'future',label:'这期及后续未完成日程'}]} onChange={setScope}/>}
          {(!(row.task.seriesId||row.task.recurrenceAnchor)||scope==='future')&&<RepeatFields value={repeat} onChange={setRepeat} checkinEnabled={checkinEnabled} onCheckinChange={setCheckinEnabled}/>}
          {(row.task.seriesId||row.task.recurrenceAnchor)&&<div className="plan-series-actions"><button className="quiet-button" type="button" disabled={busy||!permitted} onClick={()=>onSeries(row.task,true)}>从这一期停止重复</button><small>保留已经完成的历史记录</small></div>}
          <div className="plan-form-pair" style={{ display: 'flex', gap: 12 }}>
            <div className="plan-choice-field">
              <span>优先级</span>
              <GlassChoices label="优先级" value={priority} options={Object.entries(PRIORITY_LABEL).map(([value,label])=>({value,label}))} onChange={setPriority}/>
            </div>
            <label className="field" style={{ flex: 1 }}>
              <span>清单</span>
              <input value={list} onChange={e => setList(e.target.value)} placeholder="工作/生活/学习..." />
              <FieldHint path="todos.0.list" value={list}/>
            </label>
          </div>
          <PlanEntityFields context={entityContext} value={planEntities} onChange={setPlanEntities}/>
          {!row.windowId&&editableWindows(data.windows).length>0&&<section className="copy-shared-task"><h4>复制到共享窗口</h4><p>创建新共享任务，私人原记录与完成历史保留。</p><GlassSelect label="复制到共享窗口" value={copyWindow} options={editableWindows(data.windows).map(w=>({value:w.id,label:w.name}))} onChange={setCopyWindow} placeholder="选择共享窗口"/><button type="button" className="quiet-button" disabled={busy||!copyWindow} onClick={()=>onCopy({...row.task,title:title.trim(),description,plannedDate,time,dueDate,dueTime,priority,list,tags:tagsInput.split(/[,，]/).map(t=>t.trim()).filter(Boolean),subtasks,repeat,entities:planEntities,...classification},copyWindow,copyId)}>复制并共享</button></section>}
          {/* 子任务 */}
          <div className="field">
            <span>子任务</span>
            <div className="todo-subtasks-edit">
              {subtasks.map((st, i) => (
                <div key={st.id} className="todo-subtask-row">
                  <input type="checkbox" checked={st.done} onChange={() => {
                    const next = [...subtasks]; next[i] = { ...st, done: !st.done }; setSubtasks(next);
                  }} />
                  <input value={st.title} placeholder="子步骤" onChange={e => {
                    const next = [...subtasks]; next[i] = { ...st, title: e.target.value }; setSubtasks(next);
                  }} />
                  <button className="square-button" onClick={() => setSubtasks(subtasks.filter((_, j) => j !== i))}>
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <button className="quiet-button" onClick={addSubtask}><Plus size={14} />添加子任务</button>
            </div>
          </div>
        </div>
        <div className="todo-modal-footer"><button type="button" className="quiet-button plan-delete-inline" disabled={busy||!permitted} onClick={()=>onDelete()}>{row.task.deletedAt?'永久删除':'删除任务'}</button><div style={{flex:1}}/><PlanActionDock busy={busy} disabled={!title.trim()||!permitted} onCancel={onClose} onConfirm={save} label="保存"/></div>
      </div>
    </PlanDialog>
  );
}

export function TodoPanel({ account='local',date, source, prepare, changed, onOpen, onClose, onPrints, revision = 0, focusId, toolbarAction, onNavigationChange, fullscreen, onToggleFullscreen, theme, onTheme, entityContext,active=true,onCreateRequest,searchTask }: {searchTask?:{id:number;row:ActionRow};
  account?:string;
  onCreateRequest?:(preset?:Partial<CreationDraft>)=>void;entityContext: EntityContext; theme:'light'|'dark'; onTheme:()=>void;
  date: string; source?: RecordRef; revision?: number; focusId?: string;active?:boolean;
  toolbarAction?: PlanToolAction; onNavigationChange?:(state:PlanNavigationState)=>void; fullscreen?: boolean; onToggleFullscreen?: () => void;
  prepare: (targetDate?: string) => Promise<string | undefined>;
  changed: () => Promise<void>;
  onOpen: (ref: RecordRef) => void;
  onClose: () => void;
  /** 完成一条日程后把它的打印小票抛给外层（显示在页面的小票夹里） */
  onPrints?: (receipts: Receipt[]) => void;
}) {
  const {categories}=usePlanCategories();
  const social=useSocial();const wideSearch=useWideSearch();
  const [newSharedWindow,setNewSharedWindow]=useState(false),[managingWindow,setManagingWindow]=useState<SharedWindow>();
  const [windowFilter,setWindowFilter]=useWorkspaceState(account,'plan.window','');
  const [addingCategory,setAddingCategory]=useState(false);
  const confirmation=useGlassConfirm();
  const [showFilters, setShowFilters] = useState(false);
  /** 到点提醒提前量：设备级设置，修改后立即广播给提醒桥接重排 */
  const [reminderLead, setReminderLeadState] = useState(getReminderLeadMinutes);
  const updateReminderLead = (value: string) => setReminderLeadState(setReminderLeadMinutes(Number(value)));
  const [notifyTest, setNotifyTest] = useState('');
  const [notifyInfo, setNotifyInfo] = useState<ReminderDiagnostics>();
  const runNotifyTest = async () => {
    setNotifyInfo(await reminderDiagnostics());
    setNotifyTest(await fireTestReminder());
  };
  const reminderLeadOptions = [...LEAD_PRESETS, ...(LEAD_PRESETS.includes(reminderLead) ? [] : [reminderLead])]
    .map(minutes => ({ value: String(minutes), label: minutes >= 1440 ? '提前 1 天' : minutes >= 60 ? `提前 ${minutes / 60} 小时` : `提前 ${minutes} 分钟` }));
  const createOrigin=useRef<HTMLElement|null>(null);
  const createPlan = (category?: string) => { if(onCreateRequest){onCreateRequest(category?.startsWith('shared:')?{windowId:category.slice(7)}:{category:category||undefined});return;}createOrigin.current=document.querySelector<HTMLButtonElement>('.global-create')||document.activeElement as HTMLElement;const clock=planClock();setQuickText(''); setCreateId(crypto.randomUUID()); setParsed({title:'',dueDate:clock.date,dueTime:clock.time,priority:'medium',list:'',tags:[],category:category?.startsWith('shared:')?undefined:category||undefined,windowId:category?.startsWith('shared:')?category.slice(7):undefined}); };
  useEffect(() => {
    if(toolbarAction?.kind==='create')createPlan();
    if(toolbarAction?.kind==='filters')setShowFilters(true);
    if(toolbarAction?.kind==='filter')setFilter(toolbarAction.value as PlanFilter);
    if(toolbarAction?.kind==='view')setLayout(toolbarAction.value as PlanLayout);
    if(toolbarAction?.kind==='category')setCategoryFilter(toolbarAction.value!);
    if(toolbarAction?.kind==='add-category')setAddingCategory(true);
    if(toolbarAction?.kind==='window'){setWindowFilter(toolbarAction.value||'');setCategoryFilter('all');setFilter('all');setLayout('windows');}
  }, [toolbarAction]);
  const [quickText, setQuickText] = useState('');
  const [parsed, setParsed] = useState<ParsedTodo | null>(null);
  const [sourceFilter, setSourceFilter] = useWorkspaceState(account,'plan.source','all');
  const [listFilter, setListFilter] = useWorkspaceState(account,'plan.list','');
  const [createId, setCreateId] = useState(() => crypto.randomUUID());
  const [rows, setRows] = useState<ActionRow[]>([]);
  const [filter, setFilter] = useWorkspaceState<PlanFilter>(account,'plan.filter','all');
  const [storedLayout, setLayout] = useWorkspaceState<PlanLayout>(account,'plan.layout','fortnight');
  /** 周视图已下线：历史设置里存过 'week' 的设备自动回退到两周，并一次性写回 */
  const legacyWeek = (storedLayout as string)==='week';
  const layout:PlanLayout = legacyWeek?'fortnight':storedLayout;
  useEffect(()=>{if(legacyWeek)setLayout('fortnight');},[legacyWeek,setLayout]);
  const [calendarDate,setCalendarDate]=useWorkspaceState(account,'plan.date',today());
  const [calendarNavigation,setCalendarNavigation]=useState(0);
  const [monthDates,setMonthDates]=useWorkspaceState<Record<string,string>>(account,'plan.monthDates',{});
  const [showAllHours,setShowAllHours]=useWorkspaceState(account,'plan.allHours',false);
  const [calendarInteraction,setCalendarInteraction]=useState({dragging:false,pending:false,saving:false});
  const panel=useRef<HTMLElement>(null),searchTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),searchSequence=useRef(0);
  const recordSearch=useGlobalSearch(),searchText=recordSearch.query,setSearchText=recordSearch.setQuery,searchQuery=recordSearch.expression;
  const [knownSearch,setKnownSearch]=useState<{account:string;rows:ActionRow[]}>({account,rows:[]});
  useEffect(()=>{const found=recordSearch.items.flatMap(item=>item.row?[item.row]:[]);if(found.length)setKnownSearch(old=>({account,rows:mergeSearchRows(old.account===account?old.rows:[],found)}));},[recordSearch.items,account]);
  const foundRows=useMemo(()=>recordSearch.items.flatMap(item=>item.row?[item.row]:[]),[recordSearch.items]);
  const foundKeys=useMemo(()=>new Set(foundRows.map(searchTaskKey)),[foundRows]);
  const diaryHits=useMemo(()=>recordSearch.items.filter(item=>!item.row),[recordSearch.items]);
  const searchDates=useMemo(()=>matchingDates(recordSearch.items),[recordSearch.items]);
  const [searchDate,setSearchDate]=useState('');
  const calendarOrigin=useRef<{account:string;date:string;monthDates:Record<string,string>}|undefined>(undefined),locatedExpression=useRef('');
  type SearchPosition={selector:string;index:number;left:number;top:number;open?:boolean};
  const searchOrigins=useRef(new Map<string,SearchPosition[]>()),searchScope=`${account}:${layout}:${calendarDate}`;
  const [searchRequest,setSearchRequest]=useState<{id:number;locate:boolean;restore?:SearchPosition[]}>(),[calendarSearchCount,setCalendarSearchCount]=useState(0);
  const matchesSearch=useCallback((row:ActionRow)=>!searchQuery||foundKeys.has(searchTaskKey(row)),[searchQuery,foundKeys]);
  const reportSearchCount=useCallback((count:number)=>setCalendarSearchCount(old=>old===count?old:count),[]);
  const goSearchDate=(target:string)=>{if(calendarInteraction.pending||calendarInteraction.dragging||calendarInteraction.saving)return;setSearchDate(target);setCalendarDate(target);setMonthDates(old=>({...old,[target.slice(0,7)]:target}));setSearchRequest({id:++searchSequence.current,locate:true});};
  /** 工具栏翻期与日历左右滑动共用同一套落点逻辑 */
  const changeCalendarAnchor=(target:string)=>{setCalendarNavigation(n=>n+1);setCalendarDate(target);if(layout==='month'&&target===today())setMonthDates(old=>({...old,[target.slice(0,7)]:target}));};
  useEffect(()=>{if(!searchQuery){locatedExpression.current='';return;}if(recordSearch.loading||recordSearch.error||locatedExpression.current===recordSearch.scope+':'+searchQuery)return;locatedExpression.current=recordSearch.scope+':'+searchQuery;const target=nearestSearchDate(searchDates,calendarDate);if(target)goSearchDate(target);else setSearchRequest({id:++searchSequence.current,locate:true});},[searchQuery,recordSearch.scope,recordSearch.loading,recordSearch.error,searchDates]);
  useEffect(()=>{if(!searchQuery&&!calendarInteraction.pending&&calendarOrigin.current){const origin=calendarOrigin.current;calendarOrigin.current=undefined;if(origin.account===account){setCalendarDate(origin.date);setMonthDates(origin.monthDates);}}},[searchQuery,calendarInteraction.pending,account]);
  useEffect(()=>{locatedExpression.current='';calendarOrigin.current=undefined;setSearchDate('');},[account]);
  const applySearch=(value:string,locate=false)=>{clearTimeout(searchTimer.current);const text=value.trim();if(text&&!calendarOrigin.current)calendarOrigin.current={account,date:calendarDate,monthDates};if(text&&!searchOrigins.current.has(searchScope)){
    const positions:SearchPosition[]=[];for(const selector of ['.calendar-scroll','.plan-list-view','.plan-windows-track','.plan-window-list','.plan-board-scroll','details.calendar-unarranged'])panel.current?.querySelectorAll<HTMLElement>(selector).forEach((el,index)=>positions.push({selector,index,left:el.scrollLeft,top:el.scrollTop,...el instanceof HTMLDetailsElement?{open:el.open}:{}}));searchOrigins.current.set(searchScope,positions);
   }const restoreScope=`${account}:${layout}:${calendarOrigin.current?.date||calendarDate}`,restore=text?undefined:searchOrigins.current.get(restoreScope);if(!text)searchOrigins.current.delete(restoreScope);setSearchRequest({id:++searchSequence.current,locate,restore});};
  const changeSearch=(text:string)=>{if(text.trim()){applySearch(text);setSearchText(text);}else{recordSearch.clear();applySearch('');}};
  useEffect(()=>{if(!active)return;clearTimeout(searchTimer.current);searchTimer.current=setTimeout(()=>applySearch(searchText),200);return()=>clearTimeout(searchTimer.current);},[searchText,account,active,searchScope]);
  useLayoutEffect(()=>{if(!searchRequest?.restore)return;let inner=0;const outer=requestAnimationFrame(()=>{inner=requestAnimationFrame(()=>{const positions=(searchRequest.restore||[]).map(position=>({position,el:panel.current?.querySelectorAll<HTMLElement>(position.selector)[position.index]}));for(const {position,el} of positions)if(el instanceof HTMLDetailsElement&&position.open!==undefined)el.open=position.open;for(const {position,el} of positions)if(el){el.scrollLeft=position.left;el.scrollTop=position.top;}});});return()=>{cancelAnimationFrame(outer);cancelAnimationFrame(inner);};},[searchRequest]);

  const [scheduleRows,setScheduleRows]=useState<ActionRow[]>([]);
  const [nextCursor,setNextCursor]=useState<string>();
  const [scheduleRange,setScheduleRange]=useState({from:today(),to:shiftDate(today(),90)});
  const [horizon,setHorizon]=useState(90);
  const queryEpoch=useRef(0);
  const committedVersions=useRef(new Map<string,{before:Set<string>;after:string}>());
  const [categoryFilter,setCategoryFilter] = useWorkspaceState(account,'plan.category','all');
  const [viewFilter,setViewFilter] = useWorkspaceState(account,'plan.view','');
  const [views,setViews] = useState<PlanView[]>([]);
  const [retryMove,setRetryMove] = useState<{row:ActionRow;patch:Classification}>();
  const [batch,setBatch] = useState<Classification>();
  const [busy, setBusy] = useState(false);
  const [loading,setLoading]=useState(true);
  const [error, setError] = useState('');
  const [refreshWarning,setRefreshWarning]=useState('');
  const [editing, setEditing] = useState<ActionRow | null>(null);
  const [inspectRequest,setInspectRequest]=useState<{id:number;row:ActionRow}>();
  useEffect(()=>{if(searchTask){setEditing(searchTask.row);setError('');}},[searchTask]);
  const [completing, setCompleting] = useState<ActionRow | null>(null);

  const [, tick] = useState(0);
  useEffect(() => { if(!active)return;const timer = window.setInterval(() => tick(n => n + 1), 60000); return () => clearInterval(timer); }, [active]);
  const refresh = async () => {
    const epoch=++queryEpoch.current,[privateData,sharedData]=await Promise.all([api.actions(),api.sharedTasks()]);const data=[...privateData.tasks,...sharedData.tasks||[]];
    const roots=data.filter(r=>r.task.recurrenceAnchor);
    const range=layout==='fortnight'||layout==='month'?calendarRange(calendarDate,layout):{from:roots.reduce((d,r)=>r.task.recurrenceAnchor!<d?r.task.recurrenceAnchor!:d,today()),to:shiftDate(today(),horizon)};
    const [projected,sharedProjected]=await Promise.all([api.schedule(range.from,range.to),api.sharedTasks(range.from,range.to)]);
    if(epoch!==queryEpoch.current)return;
    setScheduleRange(range);setRows(data);setScheduleRows([...projected.tasks,...sharedProjected.tasks||[]]);setNextCursor(projected.nextCursor);
    setError(previous=>previous==='计划读取失败，请重试。'?'':previous);
  };
  const projectionKey=layout==='fortnight'||layout==='month'?`${layout}:${calendarDate}`:`overview:${horizon}`;
  useEffect(() => {if(!active)return;let current=true;setLoading(true);void refresh().catch(() => setError('计划读取失败，请重试。')).finally(()=>{if(current)setLoading(false);});return()=>{current=false;};}, [active,revision,projectionKey]);
  useEffect(()=>{
    const origin=createOrigin.current;
    if(parsed||busy||loading||!origin?.classList.contains('workspace-create-button'))return;
    let frame=0;
    const restore=()=>{
      if(!origin.isConnected){createOrigin.current=null;return;}
      // Navigation state reaches the footer in the parent after this commit.
      if(origin.hasAttribute('disabled')){frame=requestAnimationFrame(restore);return;}
      origin.focus({preventScroll:true});createOrigin.current=null;
    };
    frame=requestAnimationFrame(()=>{frame=requestAnimationFrame(restore);});
    return()=>cancelAnimationFrame(frame);
  },[parsed,busy,loading]);
  useEffect(() => { if (focusId) { setFilter('all'); setSourceFilter('all'); setListFilter(''); } }, [focusId, revision]);
  useEffect(() => { if(focusId){setLayout('list');setCategoryFilter('all');setViewFilter('');} },[focusId]);
  useEffect(() => { let active = true; if (source) { setQuickText(source.summary); setParsed({title: source.summary, dueDate:planClock().date,dueTime:planClock().time,priority:'medium',list:'',tags:[]}); setCreateId(crypto.randomUUID()); void api.loadDiary(source.date).then(({document}) => { const event = source.kind === 'facts' ? document.facts.events.find(e=>e.id===source.id) : undefined; const entry = source.kind !== 'facts' && source.kind !== 'todo' ? document.entries?.[source.kind].find(e=>e.id===source.id) : undefined; const entities = event ? [...event.people,...event.places,...event.activities,...event.foods] : entry?.sources || []; if(active) setParsed(p=>p && p.entities === undefined ? {...p,entities} : p); }).catch(()=>{}); } return ()=>{active=false}; }, [source]);

  const run = async (input: ActionInput) => {
    setBusy(true); setError('');setRefreshWarning('');
    try {
      const ownVersion = await prepare(input.windowId?undefined:input.date);
      const known=committedVersions.current.get(input.date),expected=ownVersion||input.version;
      // Advance only a version superseded by our own writes; external changes still conflict.
      const version=known?.before.has(expected)?known.after:expected;
      const result:{diary?:DiaryResponse;row?:ActionRow;refreshWarning?:string}=input.windowId?await api.sharedAction(input.windowId,input):await api.changeAction({ ...input, version });
      if(result.diary?.version)committedVersions.current.set(input.date,{before:new Set([...(known?.after===version?known.before:[]),version]),after:result.diary.version});
      if(input.mode==='update'){
        const savedTask=result.row?.task||result.diary?.document.todos.find(t=>t.id===input.task.id)||input.task;
        const committed=(list:ActionRow[])=>list.map(row=>row.windowId===input.windowId&&row.date===input.date&&row.task.id===input.task.id?result.row||{...row,task:savedTask,version:result.diary?.version||row.version}:row);
        setRows(committed);setScheduleRows(committed);
      }
      if(input.mode==='complete'||(input.mode==='status'&&input.nextStatus==='done')){
        const saved=result.row?.task||input.task;
        onPrints?.([taskReceipt({...saved,completedAt:saved.completedAt||new Date().toISOString()})]);
      }
      if(result.refreshWarning)setRefreshWarning(result.refreshWarning);
      const refreshed=await Promise.allSettled([refresh(),changed()]);
      if(refreshed.some(result=>result.status==='rejected'))setRefreshWarning('计划已保存，列表或关联信息刷新失败');
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试。');
      await refresh().catch(()=>{});
      return false;
    } finally {
      setBusy(false);
    }
  };

  const act = (row: ActionRow, mode: ActionInput['mode'], task?: Todo, extra?: Partial<ActionInput>) =>
    row.readOnly?Promise.resolve(false):run({ windowId:row.windowId,mode, date: row.date, version: row.version, task: task || row.task, operationId: crypto.randomUUID(), ...extra });

  const confirmCreate = async () => {
    if (!parsed || busy) return;
    setBusy(true); setError('');
    try {
      await prepare(source?.date || date);
      const owner = await api.loadDiary(source?.date || date);
      const sourceEvent = source?.kind === 'facts' ? owner.document.facts.events.find(e => e.id === source.id) : undefined;
      const sourceEntry = source && source.kind !== 'facts' && source.kind !== 'todo' ? owner.document.entries?.[source.kind].find(e => e.id === source.id) : undefined;
      const task: Todo = {
        category:parsed.category, important:parsed.important, urgent:parsed.urgent, startDate:parsed.startDate, startTime:parsed.startTime, reminderLead:parsed.reminderLead, reminderCount:parsed.reminderCount,
        entities: parsed.entities ?? (sourceEvent ? [...sourceEvent.people, ...sourceEvent.places, ...sourceEvent.activities, ...sourceEvent.foods] : sourceEntry?.sources),
        id: createId,
        title: parsed.title.trim(),
        done: false,
        status: 'todo',
        time: parsed.dueTime,
        plannedDate: parsed.dueDate,
        dueDate: parsed.dueDate,
        dueTime: parsed.dueTime,
        priority: parsed.priority,
        list: parsed.list,
        tags: parsed.tags,
        description: parsed.description || '',
        subtasks: [],
        repeat: parsed.repeat||null,
        checkinEnabled:parsed.checkinEnabled??false,
        attachments: [],
        createdAt: new Date().toISOString(),
        source,
      };
      if (await run({ windowId:parsed.windowId,mode: 'create', date: owner.document.date, version: owner.version, sourceVersion: owner.version, task, operationId: createId })) {
        setQuickText('');
        setParsed(null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '创建失败');
    } finally {
      setBusy(false);
    }
  };

  // Restoring removes the linked completion fact and starts a new completion cycle.
  const onCheck = async (row: ActionRow) => {
    if(row.readOnly)return;
    if(row.windowId){if(await confirmation.confirm(row.task.done?'恢复此共享日程？仍在窗口内的成员将撤销对应完成事实。':'完成此共享日程？所有已加入成员将各生成一条完成事实。'))void act(row,row.task.done?'restore':'complete');return;}
    if (row.task.done || row.restorePending) {
      if (row.task.completion?.kind !== 'facts' || await confirmation.confirm('恢复计划将删除这项计划自动生成的完成事实，并恢复为待开始。继续？')) {
        void act(row, 'restore');
      }
    } else {
      setCompleting(row);
    }
  };

  const onEdit = (row: ActionRow) => setEditing(row);
  const onDelete = async (row: ActionRow) => {
    if(row.task.deletedAt){if(await confirmation.confirm('永久删除此计划？关联日记仍保留。'))void act(row,'purge');return;}
    if (await confirmation.confirm('删除此计划？（移入回收站，可恢复）')) {
      void act(row, 'delete');
    }
  };

  const onStatus = async (row: ActionRow, status: 'todo' | 'doing' | 'done' | 'cancelled') => {
    if(row.windowId){if(status==='done'){void onCheck(row);}else void act(row,'status',row.task,{nextStatus:status});return;}
    if ((status === 'todo' || status === 'doing') && row.task.completion?.kind === 'facts' && !await confirmation.confirm('撤销完成将删除这项计划关联的完成事实。继续？')) return;
    if (status === 'done') setCompleting(row); else void act(row, 'status', row.task, { nextStatus: status });
  };

  const saveEdit = (updated: Todo) => {
    if (!editing) return;
    const latest = editing.windowId?editing:combined.find(r=>r.task.id===editing.task.id) || editing;
    void act(latest, 'update', updated).then(ok => { if (ok) setEditing(null); });
  };

  const finish = async (record: CaptureDraft | undefined, operationId: string) => {
    if (!completing || busy) return false;
    const row = rows.find(r => r.date === completing.date && r.task.id === completing.task.id) || completing;
    setBusy(true); setError('');
    try {
      const savedVersion = record ? await prepare(record.date) : undefined;
      const target = record ? await api.loadDiary(record.date) : undefined;
      const ok = await run({ mode: 'complete', date: row.date, version: record?.date === row.date && savedVersion ? savedVersion : row.version, task: row.task, operationId,
        ...(record && target ? { completionRecord: { ...record, kind: record.kind === 'plan' ? 'facts' : record.kind, version: target.version } } : {}) });
      if (ok) setCompleting(null);
      return ok;
    } catch(e) { setError(e instanceof Error ? e.message : '保存失败'); return false; }
    finally { setBusy(false); }
  };
  const combined=useMemo(()=>Array.from(new Map([...rows.filter(r=>!r.task.recurrenceAnchor),...scheduleRows].map(r=>[(r.windowId||'private')+':'+r.task.id,r])).values()),[rows,scheduleRows]);
  const navigation:PlanNavigationState={filter,layout,category:categoryFilter,categories,saving:calendarInteraction.saving,createDisabled:loading||busy||calendarInteraction.saving,restricted:!!searchQuery||sourceFilter!=='all'||!!listFilter||!!viewFilter||!!windowFilter||categoryFilter!=='all'||filter!=='all',counts:Object.fromEntries((['all','today','upcoming','overdue','done','trash'] as const).map(key=>[key,combined.filter(row=>matchesPlan(row.task,key,undefined,row.span)).length])) as PlanNavigationState['counts']};
  const navigationSignature=JSON.stringify(navigation);
  useEffect(()=>{onNavigationChange?.(navigation);},[navigationSignature,onNavigationChange]);
  const searchAuthority=useMemo(()=>{const windows=new Map(social.data.windows.map(window=>[window.id,window]));return mergeSearchRows(mergeSearchRows(knownSearch.account===account?knownSearch.rows:[],combined),foundRows).filter(row=>!row.windowId||windows.has(row.windowId)).map(row=>row.windowId?{...row,role:windows.get(row.windowId)!.role,readOnly:windows.get(row.windowId)!.role==='viewer'}:row);},[combined,knownSearch,account,foundRows,social.data.windows]);
  const baseVisible = useMemo(()=>searchQuery||calendarInteraction.pending?searchAuthority:combined.filter(r => matchesPlan(r.task, filter,undefined,r.span))
    .filter(r=>categoryFilter==='all'||!r.windowId&&r.task.category===categoryFilter)
    .filter(r=>!windowFilter||(windowFilter==='private'?!r.windowId:r.windowId===windowFilter))
    .filter(r=>!viewFilter||views.find(v=>v.id===viewFilter)?.tags.some(tag=>r.task.tags.includes(tag)))
    .filter(r => sourceFilter === 'all' || (sourceFilter === 'diary' ? !!r.task.source : !r.task.source))
    .filter(r => !listFilter || r.task.list === listFilter)
    .sort((a,b) => ((a.task.dueDate || a.task.plannedDate || '9999') + (planDueTime(a.task))).localeCompare((b.task.dueDate || b.task.plannedDate || '9999') + (planDueTime(b.task)))),[combined,searchQuery,calendarInteraction.pending,searchAuthority,filter,categoryFilter,windowFilter,viewFilter,views,sourceFilter,listFilter]);
  const visible=useMemo(()=>baseVisible.filter(matchesSearch),[baseVisible,matchesSearch]);
  const calendarLayout=layout==='fortnight'||layout==='month',searchCount=recordSearch.total,displayFilter=searchQuery?'all':filter;
  const beforeSearchDate=[...searchDates].reverse().find(date=>date<(searchDate||calendarDate)),afterSearchDate=searchDates.find(date=>date>(searchDate||calendarDate));
  const searchControl=<PlanSearchBox value={searchText} onChange={changeSearch} onSearch={()=>{const target=nearestSearchDate(searchDates,calendarDate);if(target)goSearchDate(target);else applySearch(searchText,true);}} disabled={calendarInteraction.dragging||calendarInteraction.saving}/>;

  const move=async(row:ActionRow,patch:Classification)=>{
    if(busy)return;
    if(row.readOnly)return;
    if(row.windowId&&patch.category!==undefined){setError('共享日程的窗口归属不通过私人分类拖动更改。');return;}
    setRetryMove({row,patch});
    try {
      const latest=(row.windowId?(await api.sharedTasks()).tasks:(await api.actions()).tasks).find(r=>r.task.id===row.task.id&&r.date===row.date)||row;
      if(await act(latest,'update',{...latest.task,...patch}))setRetryMove(undefined);
    } catch(e) { setError(e instanceof Error?e.message:'归类失败，请重试'); }
  };
  const batchSave=async()=>{
    if(!batch||busy)return;setBusy(true);setError('');
    try{for(const row of visible.filter(r=>!r.readOnly&&quadrant(r.task)==='unclassified'&&!r.task.deletedAt)){
      if(row.windowId){await api.sharedAction(row.windowId,{mode:'update',date:row.date,version:row.version,task:{...row.task,important:batch.important,urgent:batch.urgent},operationId:crypto.randomUUID()});continue;}
      await prepare(row.date);const loaded=(await api.actions()).tasks;const latest=loaded.find(r=>r.date===row.date&&r.task.id===row.task.id)||{...row,version:loaded.find(r=>r.date===row.date)?.version||row.version};
      await api.changeAction({mode:'update',date:latest.date,version:latest.version,task:{...latest.task,...batch},operationId:crypto.randomUUID()});
    }await refresh();await changed();setBatch(undefined);}catch(e){setError(`批量归类部分未完成：${e instanceof Error?e.message:'请重试'}`);await refresh();}finally{setBusy(false);}
  };
  const rangeLabels: Record<PlanFilter,string> = {all:'全部',today:'今日',upcoming:'即将开始',done:'已完成',trash:'回收站',overdue:'逾期'};
  const hasExtraFilters = sourceFilter !== 'all' || !!listFilter || !!viewFilter||!!windowFilter;
  const hasUnclassified = visible.some(r=>quadrant(r.task)==='unclassified'&&!r.task.deletedAt);
  const categoryControls = <nav className="plan-category-tabs" aria-label="事项类别">{[{id:'all',name:'全部',color:''},...categories].map(c=><button type="button" key={c.id} style={categoryStyle(c.color)} data-custom-category={c.id.startsWith('cat-')} data-plan-drop={c.id==='all'?undefined:'category:'+c.id} aria-pressed={categoryFilter===c.id} className={`category-${c.id}`} onClick={()=>setCategoryFilter(c.id)}>{c.name}</button>)}<button type="button" className="plan-category-add" aria-label="添加计划类别" title="添加类别" onClick={()=>setAddingCategory(true)}><Plus size={16}/></button></nav>;
  const filterControls = <><section className="plan-filter-section"><h3>共享窗口</h3><GlassSelect label="窗口筛选" value={windowFilter} onChange={setWindowFilter} options={[{value:'',label:'全部日程'},{value:'private',label:'仅私人日程'},...social.data.windows.map(w=>({value:w.id,label:w.name,color:w.color}))]}/><button className="quiet-button" onClick={()=>{setShowFilters(false);setNewSharedWindow(true);}}>新建共享窗口</button></section><section className="plan-filter-section"><h3>时间与状态</h3><nav className="todo-filters" aria-label="计划范围">{(['all','today','upcoming','overdue','done','trash'] as const).map(key=><button type="button" key={key} className="quiet-button" aria-pressed={filter===key} onClick={()=>setFilter(key)}>{rangeLabels[key]}</button>)}</nav></section>
    <section className="plan-filter-section"><h3>来源与清单</h3><div className="capture-row plan-source-filters"><label>来源<GlassSelect label="来源" value={sourceFilter} onChange={setSourceFilter} options={[{value:'all',label:'全部来源'},{value:'self',label:'自主创建'},{value:'diary',label:'来自日记'}]}/></label><label>清单<GlassSelect label="清单" value={listFilter} onChange={setListFilter} options={[{value:'',label:'全部清单'},...[...new Set(rows.map(r=>r.task.list).filter(Boolean))].map(value=>({value,label:value}))]}/></label></div></section>
    <section className="plan-filter-section"><h3>标签视图</h3><PlanViews active={viewFilter} onSelect={setViewFilter} onLoad={setViews}/></section>
    {hasUnclassified&&<button type="button" className="quiet-button plan-batch-button" onClick={()=>{setShowFilters(false);setBatch({category:null,important:null,urgent:null});}}>批量归类</button>}</>;
  const openCompletion=(r:ActionRow)=>{if(r.windowId){void onCheck(r);return;}if(r.pendingRecord&&!r.completionPending)setCompleting(r);else if(r.task.completion)onOpen(r.task.completion);else setCompleting(r);};
  const renderItem=(row:ActionRow,handle?:ReactNode)=><TodoItem key={`${row.windowId||''}:${row.date}:${row.task.id}`} row={row} busy={busy||!!row.readOnly} handle={handle} onMove={(r,p)=>void move(r,p)} onCheck={r=>r.task.deletedAt?void act(r,'restore'):onCheck(r)} onEdit={onEdit} onDelete={onDelete} onStatus={onStatus} onOpenSource={onOpen} onOpenCompletion={openCompletion}/>;
  return (
    <section ref={panel} className="panel-section todo-panel" aria-busy={loading} data-fullscreen={fullscreen ? 'true' : undefined} aria-label="我的计划">
      {confirmation.dialog}
      {refreshWarning&&<div className="refresh-warning" role="status">{refreshWarning}<button type="button" className="quiet-button" onClick={()=>void Promise.all([refresh(),changed()]).then(()=>setRefreshWarning('')).catch(()=>{})}>重试刷新</button></div>}
      {addingCategory&&<AddPlanCategory onClose={()=>setAddingCategory(false)}/>}
      {newSharedWindow&&<SharedWindowDialog onCreated={window=>{setManagingWindow(window);setWindowFilter('');setLayout('windows');}} onClose={()=>setNewSharedWindow(false)}/>}
      {managingWindow&&<SharedWindowDialog initial={managingWindow} onClose={()=>setManagingWindow(undefined)}/>}
      {source && (
        <p style={{ color: 'var(--muted)', fontSize: 13 }}>
          来源：{source.summary}
          <button className="quiet-button" onClick={() => onOpen(source)}>查看原记录</button>
        </p>
      )}

      {retryMove&&<p role="status" className="plan-retry">分类选择已保留。<button disabled={busy} onClick={()=>void move(retryMove.row,retryMove.patch)}>重试归类</button><button onClick={()=>setRetryMove(undefined)}>取消</button></p>}

      {error && (
        <div role="alert" style={{ color: 'var(--red)', padding: '8px 12px', background: 'var(--red-soft)', borderRadius: 10, marginTop: 8 }}>
          <p style={{ margin: 0 }}>{error}</p>
          <button className="quiet-button" disabled={busy} onClick={() => void refresh().catch(() => setError('刷新失败，请检查连接。'))}>刷新版本，保留输入</button>
        </div>
      )}

      <PlanToolbar search={wideSearch?searchControl:undefined} layout={layout} onLayout={next=>{setLayout(next);if(searchQuery)setSearchRequest({id:++searchSequence.current,locate:true});}} anchor={calendarDate} onAnchor={changeCalendarAnchor} filter={displayFilter} filterLabel={rangeLabels[displayFilter]} restricted={!!searchQuery||hasExtraFilters||categoryFilter!=='all'||filter!=='all'} saving={calendarInteraction.saving} onFilters={()=>searchQuery?recordSearch.open():setShowFilters(true)} theme={theme} onTheme={onTheme} fullscreen={fullscreen} onToggleFullscreen={onToggleFullscreen}/>
      <div className="plan-filter-search-row"><nav className="plan-time-tabs" hidden={!!searchQuery} aria-label="时间与状态"><GlassSegments label="筛选时间与状态" value={filter} options={(['all','today','upcoming','overdue','done','trash'] as const).map(value=>({value,label:rangeLabels[value]}))} onChange={setFilter}/></nav>{!wideSearch&&searchControl}</div>

      {searchQuery&&<div className="plan-search-status" aria-busy={recordSearch.loading}><span role="status">{recordSearch.loading?'正在搜索全部记录…':recordSearch.error?'搜索失败，输入已保留':<>共 <b>{searchCount}</b> 条{calendarLayout&&<> · 当前日期范围 {calendarSearchCount} 条</>}</>}</span>{recordSearch.error?<button type="button" className="quiet-button" onClick={recordSearch.retry}>重试搜索</button>:calendarLayout&&<div className="plan-search-dates" aria-label="匹配日期"><button type="button" className="quiet-button" aria-label="上一个匹配日期" disabled={!beforeSearchDate||calendarInteraction.pending||calendarInteraction.saving} onClick={()=>beforeSearchDate&&goSearchDate(beforeSearchDate)}>‹</button><span>{searchDate||'匹配日期'}</span><button type="button" className="quiet-button" aria-label="下一个匹配日期" disabled={!afterSearchDate||calendarInteraction.pending||calendarInteraction.saving} onClick={()=>afterSearchDate&&goSearchDate(afterSearchDate)}>›</button></div>}<button type="button" className="quiet-button" onClick={()=>changeSearch('')}>清除搜索</button>{!recordSearch.loading&&!recordSearch.error&&!searchCount&&<small>没有匹配内容，可修改关键词或条件。两种展示使用同一批结果。</small>}</div>}


      {!searchQuery&&layout!=='fortnight'&&layout!=='month'&&rows.some(r=>r.task.recurrenceAnchor)&&<div className="schedule-pagination"><span>日程显示至 {scheduleRange.to}</span><button className="quiet-button" disabled={busy} onClick={()=>setHorizon(h=>h+90)}>后 90 天</button></div>}
      {!searchQuery&&nextCursor&&<div className="schedule-pagination"><span>重复日程分批加载 · {scheduleRange.from} 至 {scheduleRange.to}</span><button disabled={busy} className="quiet-button" onClick={()=>void api.schedule(scheduleRange.from,scheduleRange.to,nextCursor).then(data=>{setScheduleRows(old=>[...old,...data.tasks]);setNextCursor(data.nextCursor);}).catch(()=>setError('读取更多日程失败，请重试。'))}>加载更多日程</button></div>}
      {showFilters&&<PlanDialog label="筛选计划" busy={false} onClose={()=>setShowFilters(false)}><div className="compact-sheet"><header><div><h2>筛选计划</h2><p>调整筛选后，继续浏览当前视图。</p></div><button className="square-button" aria-label="关闭计划筛选" onClick={()=>setShowFilters(false)}><X size={20}/></button></header><TodoStats rows={combined} filter={filter} onFilter={setFilter}/><section className="plan-filter-section"><h3>事项类别</h3>{categoryControls}</section>{filterControls}<section className="plan-filter-section"><h3>日程显示</h3><label className="plan-hours-option"><input type="checkbox" checked={showAllHours} disabled={calendarInteraction.dragging||calendarInteraction.pending||calendarInteraction.saving} onChange={e=>setShowAllHours(e.target.checked)}/>显示全部时段</label><p className="plan-filter-help">关闭后压缩没有时间锚点的时段，用断点标明。拖动及待确认期间固定刻度。</p></section><section className="plan-filter-section"><h3>到点提醒</h3><label className="field"><span>提前</span><GlassSelect label="提醒提前量" value={String(reminderLead)} options={reminderLeadOptions} onChange={updateReminderLead}/></label><p className="plan-filter-help">到点时弹出应用内提醒，并自动发送系统级通知（通知栏与锁屏可见）。安卓 12 起精确闹钟需在系统设置中允许，否则提示可能延后。</p><div className="plan-notify-test"><button type="button" className="quiet-button" disabled={busy} onClick={()=>void runNotifyTest()}>发送测试通知（8 秒后）</button>{notifyTest&&<p role="status">{notifyTest}</p>}{notifyInfo&&!notifyInfo.native&&<p className="plan-filter-help">浏览器通知权限：{notifyInfo.webPermission==='granted'?'已允许':notifyInfo.webPermission==='denied'?'已拒绝，请在浏览器站点设置中开启':'未申请'}</p>}{notifyInfo&&notifyInfo.native&&<p className="plan-filter-help">通知权限：{notifyInfo.permission} · 待发提醒 {notifyInfo.pending} 条 · 渠道 {notifyInfo.channels.join('、')||'无'}</p>}</div></section><section className="plan-filter-section"><h3>任务颜色</h3><div className="plan-urgency-legend" aria-label="任务颜色说明">{QUADRANTS.map(q=><span key={q.id} style={urgencyStyle(q)}><i className="plan-urgency-dot" aria-hidden="true"/>{q.label}</span>)}<span>未设置：待分类</span></div></section><footer><button className="quiet-button" onClick={()=>{setFilter('all');setCategoryFilter('all');setSourceFilter('all');setListFilter('');setViewFilter('');setWindowFilter('');changeSearch('');}}>重置筛选</button><button className="save-button" onClick={()=>setShowFilters(false)}>显示 {visible.length} 项</button></footer></div></PlanDialog>}

      {/* 计划列表 */}
      {searchQuery&&!calendarLayout&&!visible.length&&!!diaryHits.length?<section className="plan-search-diary-results" data-full aria-label="匹配的日记"><SearchDiaryHits items={diaryHits} onOpen={item=>void recordSearch.select(item)}/></section>:displayFilter==='trash'||layout==='list'?<ul className="todo-list plan-list-view">
        {visible.map(row => (
          <TodoItem
            onMove={(r,p)=>void move(r,p)}
            key={`${row.date}:${row.task.id}`}
            row={row}
            busy={busy||!!row.readOnly}
            onCheck={r => r.task.deletedAt ? void act(r,'restore') : onCheck(r)}
            onEdit={onEdit}
            onDelete={onDelete}
            onStatus={onStatus}
            onOpenSource={onOpen}
            onOpenCompletion={openCompletion}
          />
        ))}
        {!!diaryHits.length&&<li className="plan-search-diary-results"><SearchDiaryHits items={diaryHits} onOpen={item=>void recordSearch.select(item)}/></li>}
      </ul>:layout==='fortnight'||layout==='month'?<PlanCalendar diarySearch={{items:diaryHits,onOpen:item=>void recordSearch.select(item)}} search={{query:searchQuery,matches:matchesSearch,navigation:searchRequest,onCount:reportSearchCount}} inspectRequest={inspectRequest} navigationRevision={calendarNavigation} onAnchor={changeCalendarAnchor} monthDate={monthDates[calendarDate.slice(0,7)]} onMonthDate={date=>{setMonthDates(old=>({...old,[calendarDate.slice(0,7)]:date}));if(searchQuery)setSearchDate(date);}} onOpenHoursSettings={()=>setShowFilters(true)} active={active} view={layout} anchor={calendarDate} showAllHours={showAllHours} onInteractionChange={setCalendarInteraction} rows={baseVisible} busy={busy} onEdit={onEdit} onToggle={r=>r.task.deletedAt?void act(r,'restore'):(r.task.done||r.task.status==='done')?onCheck(r):void act(r,'complete',r.task,{automaticRecord:true})} onMove={(row,target)=>{const latest=combined.find(r=>r.windowId===row.windowId&&r.date===row.date&&r.task.id===row.task.id)||row;if(calendarTimeConflict(row,latest)){setError('这项日程的时间或状态已在其他位置修改，本次预览已取消，请重新核对。');return Promise.resolve(false);}return act(latest,'update',{...latest.task,dueDate:target.date,dueTime:target.time,...target.startDate!==undefined?{startDate:target.startDate,startTime:target.startTime||''}:{}});}}/>:layout==='windows'?<PlanWindows scopeLabel={searchQuery?undefined:windowFilter==='private'?'私人日程':windowFilter?social.data.windows.find(w=>w.id===windowFilter)?.name||'所选共享窗口':undefined} onShowAll={()=>setWindowFilter('')} sharedWindows={social.data.windows.filter(w=>!!searchQuery||!windowFilter||w.id===windowFilter)} onAddShared={()=>setNewSharedWindow(true)} onManageShared={setManagingWindow} rows={visible} categories={!searchQuery&&windowFilter&&windowFilter!=='private'?[]:categories} busy={busy} render={renderItem} onMove={(r,p)=>void move(r,p)} onCreate={categoryId=>createPlan(categoryId)} onAddCategory={()=>setAddingCategory(true)}/>:<PlanBoard rows={visible} busy={busy} render={renderItem} onMove={(r,p)=>void move(r,p)}/>}
      {searchQuery&&!calendarLayout&&layout!=='list'&&visible.length>0&&!!diaryHits.length&&<section className="plan-search-diary-results" aria-label="匹配的日记"><SearchDiaryHits items={diaryHits} onOpen={item=>void recordSearch.select(item)}/></section>}
      {batch&&<PlanDialog busy={busy} onClose={()=>setBatch(undefined)}><div className="todo-modal"><div className="todo-modal-header"><h3>批量归类</h3><p>仅修改当前筛选范围内的待分类事项。</p></div><div className="todo-modal-body"><ClassificationFields value={batch} start={false} onChange={patch=>setBatch({...batch,...patch})}/></div><div className="todo-modal-footer"><button className="quiet-button" disabled={busy} onClick={()=>setBatch(undefined)}>取消</button><button className="save-button" disabled={busy||!batch.category||typeof batch.important!=='boolean'||typeof batch.urgent!=='boolean'} onClick={()=>void batchSave()}>应用分类</button></div></div></PlanDialog>}

      {loading&&!rows.length&&<p className="plan-loading" role="status"><Loader2 className="spin" size={18}/>正在读取日程…</p>}
      {!loading&&!recordSearch.loading&&!visible.length&&!diaryHits.length && <p className="todo-empty">{searchQuery?'没有匹配内容，可修改搜索关键词或条件。':'此范围暂无计划。可以从一条记录创建行动，也可以使用底部新增。'}</p>}

      {/* AI 识别预览模态框 */}
      {parsed && (
        <ParsePreviewModal
          entityContext={entityContext}
          text={quickText}
          parsed={parsed}
          error={error}
          busy={busy}
          onConfirm={confirmCreate}
          onEdit={patch => setParsed(p => p ? { ...p, ...patch } : p)}
          onClose={() => setParsed(null)}
        />
      )}

      {/* 修改模态框 */}
      {editing?.readOnly&&<PlanDialog busy={false} label="共享日程详情" onClose={()=>setEditing(null)}><div className="compact-sheet"><header><h2>{editing.task.title}</h2><button className="square-button" aria-label="关闭共享详情" onClick={()=>setEditing(null)}><X size={18}/></button></header><p className="shared-task-label">{editing.windowName} · 仅查看</p><p>截止：{editing.task.dueDate||'未安排'} {editing.task.dueTime||'全天'}</p><p>原定开始：{editing.task.startDate||'未设置'} {editing.task.startTime}</p><p>{editing.task.description}</p><PlanEntitySummary value={editing.task.entities||[]}/><button className="quiet-button" onClick={()=>{setInspectRequest({id:Date.now(),row:editing});setEditing(null);if(layout!=='fortnight')setLayout('fortnight');}}>查看时间段</button><button className="quiet-button" onClick={()=>setEditing(null)}>关闭</button></div></PlanDialog>}
      {editing&&!editing.readOnly && (
        <EditModal
          onCopy={(task,windowId,id)=>{void (async()=>{if(!await confirmation.confirm('把此日程复制到共享窗口？窗口成员将看到日程内容，原私人日程保留。'))return;if(await run({windowId,mode:'create',date:planClock().date,version:'0',task:{...task,id},operationId:id}))setEditing(null);})();}}
          onSeries={(task,stop)=>{if(!editing||busy)return;void (async()=>{if(stop&&!await confirmation.confirm('从这一期停止重复？已完成的记录仍保留。'))return;setBusy(true);setError('');try{const version=await prepare(editing.windowId?undefined:editing.date);if(editing.windowId)await api.sharedAction(editing.windowId,{mode:'series',date:editing.date,version:editing.version,seriesVersion:editing.seriesVersion,task,operationId:crypto.randomUUID(),from:editing.task.occurrenceDate||editing.task.recurrenceAnchor!,stop});else await api.updateSeries({date:editing.date,version:version||editing.version,task,from:editing.task.occurrenceDate||editing.task.recurrenceAnchor!,stop});await refresh();await changed();setEditing(null);}catch(e){setError(e instanceof Error?e.message:'系列修改失败');}finally{setBusy(false);}})();}}
          onInspect={()=>{setInspectRequest({id:Date.now(),row:editing});setEditing(null);if(layout!=='fortnight')setLayout('fortnight');}}
          entityContext={entityContext}
          row={editing}
          error={error}
          busy={busy}
          onSave={saveEdit}
          onDelete={()=>{onDelete(editing);setEditing(null);}}
          onClose={() => setEditing(null)}
        />
      )}

      {/* 完成模态框 */}
      {completing && (
        <PlanCompletion
          entityContext={entityContext}
          row={completing}
          busy={busy}
          onFinish={finish}
          onClose={() => setCompleting(null)}
        />
      )}
    </section>
  );
}
