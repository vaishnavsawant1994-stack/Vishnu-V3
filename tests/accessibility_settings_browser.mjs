import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const source=await readFile(new URL('../pwa/index.html',import.meta.url),'utf8');
const styleStart=source.indexOf('<style>')+7,styleEnd=source.indexOf('</style>',styleStart);
const choiceStart=source.indexOf('function settingsChoiceMarkup('),applyStart=source.indexOf('\nfunction applyAppearancePreferences',choiceStart),navStart=source.indexOf('\nfunction settingsNav',applyStart);
const accessStart=source.indexOf("else if(section==='accessibility')"),accessEnd=source.indexOf("else if(section==='chat')",accessStart),binderStart=source.indexOf("document.querySelectorAll('[data-pref-key]').forEach",accessEnd),binderEnd=source.indexOf("if($('chatRestoreDefaults'))",binderStart);
assert.ok([styleStart,choiceStart,accessStart,binderStart].every(value=>value>=0)&&styleEnd>styleStart&&applyStart>choiceStart&&navStart>applyStart&&accessEnd>accessStart&&binderEnd>binderStart,'accessibility rendering, styles and preference handler exist');
const choice=source.slice(choiceStart,applyStart).trim(),appearance=source.slice(applyStart,navStart).trim(),branch=source.slice(accessStart,accessEnd).replace("else if(section==='accessibility')","if(section==='accessibility')"),binder=source.slice(binderStart,binderEnd).trim();
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}});await page.setContent(`<style>${source.slice(styleStart,styleEnd)}</style><main id="moduleBody"></main><span id="appearanceSaveStatus"></span>`);
 await page.evaluate(({choice,appearance,branch,binder})=>{
  window.uiPreferences={appearance_motion:'standard',appearance_text_size:'default',appearance_high_contrast:false};window.preference=(key,fallback)=>window.uiPreferences[key]??fallback;window.activeModule='settings';window.$=id=>document.getElementById(id);window.showToast=()=>{};window.setPreference=async(key,value)=>{window.uiPreferences[key]=value;window.applyAppearancePreferences()};
  window.eval(`${choice}\n${appearance}\nwindow.renderAccessibility=function(section){let content='';${branch};return content;}`);
  window.applyAppearancePreferences();window.renderSettings=section=>{document.querySelector('#moduleBody').innerHTML=window.renderAccessibility(section);window.eval(binder)};
  window.renderSettings('accessibility');
 },{choice,appearance,branch,binder});
 assert.equal(await page.getByRole('heading',{name:'Accessibility'}).count(),1,'Settings exposes a dedicated Accessibility page');
 assert.equal(await page.getByRole('switch',{name:'High contrast'}).getAttribute('aria-checked'),'false');
 await page.getByRole('switch',{name:'High contrast'}).click();
 assert.equal(await page.evaluate(()=>document.documentElement.dataset.contrast),'high','high contrast applies immediately');
 assert.equal(await page.getByRole('switch',{name:'High contrast'}).getAttribute('aria-checked'),'true','state remains visible after save');
 assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--text').trim()),'#fff','dark high-contrast palette uses bright text');
 await page.evaluate(()=>document.documentElement.dataset.theme='light');assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--text').trim()),'#07192d','light high-contrast palette uses dark text');await page.evaluate(()=>document.documentElement.dataset.theme='dark');
 await page.getByRole('button',{name:'Reduced',exact:true}).click();
 assert.equal(await page.evaluate(()=>window.uiPreferences.appearance_motion),'reduced','motion choice persists and stays on Accessibility');
 await page.getByRole('button',{name:'Large',exact:true}).click();
 assert.equal(await page.evaluate(()=>window.uiPreferences.appearance_text_size),'large','text size choice persists');
 await page.keyboard.press('Tab');
 const viewport=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));assert.ok(viewport.scroll<=viewport.width+1,'Accessibility controls fit a phone viewport');
 console.log('Accessibility browser checks passed: discoverable page, persisted contrast/motion/text settings, immediate contrast and phone layout.');
}finally{await browser.close()}
