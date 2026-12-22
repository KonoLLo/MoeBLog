// Candidate reusable DOM view, not mounted by the production app.
// Supply only a previously validated schema and reviewed action dispatcher.
import type { LoginSchema, LoginViewErrors } from '../../../src/lib/readerLoginSchema'
export type LoginFormAction=Readonly<{
  action:string
  /** Only reviewed option strings and boolean toggle selections. */
  choices:Readonly<Record<string,string>>
  /** Presence only; text/password contents never leave the DOM. */
  filled:Readonly<Record<string,boolean>>
}>
let formSequence=0
function element<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string){
  const el=document.createElement(tag)
  if(text!==undefined)el.textContent=text
  return el
}
export function renderReaderLoginForm(root:HTMLElement,schema:LoginSchema,onAction:(event:LoginFormAction)=>void,errors:LoginViewErrors={}):void{
  // Reset previous step explicitly (including any typed text in detached nodes).
  root.querySelectorAll<HTMLInputElement>('input').forEach(el=>{el.value=''})
  root.replaceChildren()
  const form=element('form'),prefix='reader-login-'+(++formSequence)+'-'
  form.addEventListener('submit',event=>event.preventDefault())
  const typed=new Map<string,HTMLInputElement>(),choices=new Map<string,HTMLInputElement|HTMLSelectElement>()
  function dispatch(action:string){
    const selected:Record<string,string>=Object.create(null),filled:Record<string,boolean>=Object.create(null)
    for(const row of schema.rows){
      if(row.type!=='select'&&row.type!=='toggle')continue
      const control=choices.get(row.key)
      if(!control)return
      if(row.type==='select'){
        if(!(control instanceof HTMLSelectElement)||!row.options.includes(control.value))return
        selected[row.key]=control.value
      }else{
        if(!(control instanceof HTMLInputElement))return
        selected[row.key]=String(control.checked)
      }
    }
    for(const [key,control] of typed)filled[key]=control.value.trim().length>0
    // No typed input content, URL or executable action leaves this view.
    onAction(Object.freeze({action,choices:Object.freeze(selected),filled:Object.freeze(filled)}))
  }
  if(errors.form){
    const error=element('p',errors.form);error.setAttribute('role','alert');form.append(error)
  }
  schema.rows.forEach((row,index)=>{
    if(row.type==='label'){form.append(element('p',row.name));return}
    if(row.type==='button'){
      const b=element('button',row.name);b.type='button';b.dataset.action=row.action
      b.addEventListener('click',()=>dispatch(row.action));form.append(b);return
    }
    const wrapper=element('div'),label=element('label',row.name),id=prefix+index
    label.htmlFor=id
    let control:HTMLInputElement|HTMLSelectElement
    if(row.type==='select'){
      const select=element('select');control=select
      for(const value of row.options){const option=element('option',value);option.value=value;select.append(option)}
      select.value=row.value;choices.set(row.key,select)
    }else{
      const input=element('input');control=input;input.type=row.type==='toggle'?'checkbox':row.type
      // Browsers shouldn't treat this unconnected metadata UI as a saved login.
      input.autocomplete='off'
      if(row.type==='toggle'){
        input.checked=row.value==='true';choices.set(row.key,input)
        if(row.action){const a=row.action;input.addEventListener('change',()=>dispatch(a))}
      }else{
        if(row.hint)input.placeholder=row.hint
        typed.set(row.key,input)
      }
    }
    control.id=id;control.dataset.field=row.key
    wrapper.append(label,control)
    if(errors[row.key]){
      const error=element('p',errors[row.key]);error.id=id+'-error';error.setAttribute('role','alert')
      control.setAttribute('aria-invalid','true');control.setAttribute('aria-describedby',error.id);wrapper.append(error)
    }
    form.append(wrapper)
  })
  root.append(form)
}
