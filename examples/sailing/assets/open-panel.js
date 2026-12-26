// Paste on the Broland page after serving the unpacked kit under /boreal/.
(() => {
 const old=document.getElementById('boreal-panel')
 if(old)old.remove()
 const panel=document.createElement('div')
 panel.id='boreal-panel'
 panel.style.cssText='position:fixed;top:3vh;right:2vw;width:min(1050px,94vw);height:90vh;z-index:2147483646;background:#10383c;border-radius:14px;overflow:hidden;box-shadow:0 8px 45px #0005'
 const button=document.createElement('button')
 button.textContent='Close sailing panel ×'
 button.style.cssText='height:32px;color:white;background:none;border:none;cursor:pointer;padding:0 14px'
 button.onclick=()=>panel.remove()
 const frame=document.createElement('iframe')
 frame.title='Boréal sailing dashboard'
 frame.src='/boreal/index.html'
 frame.style.cssText='display:block;border:none;width:100%;height:calc(100% - 32px)'
 panel.append(button,frame);document.body.append(panel)
})()
