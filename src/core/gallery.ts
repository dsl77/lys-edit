import type { ExportSink } from './exporter'
import type { AssetMeta } from './types'

/**
 * Galeria para o cliente, sem servidor: uma pasta (ou ZIP) com as fotos e um index.html que
 * abre em qualquer navegador, inclusive no celular, e pode ser hospedada em qualquer lugar.
 * O cliente marca as favoritas e deixa comentários; ao terminar, gera um código de seleção que
 * o fotógrafo cola no NORVA Pro para marcar as fotos. Nada é enviado para servidor nenhum.
 */
export interface GalleryOptions {
  title: string
  studio: string
  message: string
  /** Vazio = sem senha. É só uma porta na frente da galeria, não criptografia. */
  password: string
  /** AAAA-MM-DD; vazio = sem validade. */
  expires: string
  /** 0 = sem limite. */
  maxFavorites: number
  allowDownload: boolean
  /** Fotos dentro do próprio index.html: o cliente não recebe os JPEGs soltos. */
  embed: boolean
  /** Marca d'água do fotógrafo gravada nas fotos da galeria. */
  wmOn: boolean
  /** Texto da marca; vazio usa o nome do estúdio. */
  wmText: string
  wmMode: 'canto' | 'centro' | 'mosaico'
  wmOpacity: number
  wmSize: number
  wmLogo: boolean
  /** Idioma da página do cliente; vazio segue o idioma da interface. */
  lang?: 'pt' | 'es' | 'en'
}

export const DEFAULT_GALLERY: GalleryOptions = {
  title: '',
  studio: '',
  message: 'Toque no coração das fotos que você mais gostou. Quando terminar, envie a sua seleção.',
  password: '',
  expires: '',
  maxFavorites: 0,
  allowDownload: false,
  embed: true,
  wmOn: true,
  wmText: '',
  wmMode: 'centro',
  wmOpacity: 35,
  wmSize: 100,
  wmLogo: true,
}

export interface GalleryPhoto {
  /** Identificador curto da foto no catálogo. */
  id: string
  file: string
  name: string
}

export const shortId = (a: Pick<AssetMeta, 'id'>) => a.id.replace(/-/g, '').slice(0, 10)

export interface Selection {
  /** Identificador da galeria. */
  g: string
  fav: string[]
  notes: Record<string, string>
}

const PREFIX = 'NORVA-SELECAO:'

function b64encode(s: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(s)))
}
function b64decode(s: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)))
}

export function encodeSelection(sel: Selection): string {
  return PREFIX + b64encode(JSON.stringify(sel))
}

/** Lê o código que o cliente enviou (aceita o texto da mensagem inteira, com o código no meio). */
export function decodeSelection(text: string): Selection | undefined {
  const m = text.match(/(?:NORVA|NORVA Pro)-SELECAO:([A-Za-z0-9+/=]+)/)
  if (!m) return undefined
  try {
    const v = JSON.parse(b64decode(m[1]))
    if (typeof v?.g !== 'string' || !Array.isArray(v.fav)) return undefined
    return { g: v.g, fav: v.fav.map(String), notes: typeof v.notes === 'object' && v.notes ? v.notes : {} }
  } catch {
    return undefined
  }
}

async function sha256Hex(s: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** Textos da página do cliente em espanhol e inglês (o modelo é escrito em português). */
const GALLERY_TEXT: Record<'es' | 'en', Record<string, string>> = {
  es: {
    "Enviar direto ao fotógrafo": "Enviar directo al fotógrafo",
    "Enviando...": "Enviando...",
    "Enviada! O fotógrafo já recebeu a sua seleção.": "¡Enviada! El fotógrafo ya recibió tu selección.",
    "Não foi possível enviar agora. Copie o código e mande por mensagem.": "No se pudo enviar ahora. Copia el código y envíalo por mensaje.",
    "Toque no coração das fotos que você mais gostou. Quando terminar, envie a sua seleção.": "Toca el corazón de las fotos que más te gustaron. Cuando termines, envía tu selección.",
    " de ": " de ",
    " favoritas · ": " favoritas · ",
    " fotos": " fotos",
    " fotos): ": " fotos): ",
    " fotos. Desmarque alguma para trocar.": " fotos. Desmarca alguna para cambiar.",
    "As fotos desta galeria são protegidas pelo fotógrafo.": "Las fotos de esta galería están protegidas por el fotógrafo.",
    "Baixar esta foto": "Descargar esta foto",
    "Baixar": "Descargar",
    "Comentário para o fotógrafo (ex.: clarear, recortar, preto e branco)": "Comentario para el fotógrafo (ej.: aclarar, recortar, blanco y negro)",
    "Comentário para o fotógrafo": "Comentario para el fotógrafo",
    "Copiado!": "¡Copiado!",
    "Copiar": "Copiar",
    "Copie o código abaixo e envie para o fotógrafo por WhatsApp ou e-mail. Ele traz as suas favoritas e comentários.": "Copia el código de abajo y envíalo al fotógrafo por WhatsApp o e-mail. Lleva tus favoritas y comentarios.",
    "Digite a senha que o fotógrafo enviou.": "Escribe la contraseña que te envió el fotógrafo.",
    "Entrar": "Entrar",
    "Enviar minha seleção": "Enviar mi selección",
    "Enviar por WhatsApp": "Enviar por WhatsApp",
    "Enviar por e-mail": "Enviar por e-mail",
    "Esta galeria expirou. Fale com o fotógrafo para reabrir.": "Esta galería expiró. Habla con el fotógrafo para reabrirla.",
    "Favoritar ": "Marcar como favorita ",
    "Fechar (Esc)": "Cerrar (Esc)",
    "Fechar": "Cerrar",
    "Foto ampliada": "Foto ampliada",
    "Foto anterior": "Foto anterior",
    "Galeria feita com NORVA Pro": "Galería hecha con NORVA Pro",
    "Gera a sua seleção para enviar ao fotógrafo": "Genera tu selección para enviar al fotógrafo",
    "Marcar como favorita": "Marcar como favorita",
    "Minha seleção da galeria \"": "Mi selección de la galería \"",
    "Mostrar só as fotos que você marcou": "Mostrar solo las fotos que marcaste",
    "Próxima foto": "Foto siguiente",
    "Selecione o código e copie.": "Selecciona el código y cópialo.",
    "Seleção: ": "Selección: ",
    "Senha da galeria": "Contraseña de la galería",
    "Senha incorreta.": "Contraseña incorrecta.",
    "Sua seleção": "Tu selección",
    "Só favoritas": "Solo favoritas",
    "Você pode escolher até ": "Puedes elegir hasta ",
    "Voltar": "Volver",
    " Favoritar": " Marcar como favorita",
    " Favorita": " Favorita",
    "Galeria": "Galería",
  },
  en: {
    "Enviar direto ao fotógrafo": "Send straight to the photographer",
    "Enviando...": "Sending...",
    "Enviada! O fotógrafo já recebeu a sua seleção.": "Sent! The photographer already has your selection.",
    "Não foi possível enviar agora. Copie o código e mande por mensagem.": "Could not send right now. Copy the code and send it by message.",
    "Toque no coração das fotos que você mais gostou. Quando terminar, envie a sua seleção.": "Tap the heart on the photos you like most. When you are done, send your selection.",
    " de ": " of ",
    " favoritas · ": " favorites · ",
    " fotos": " photos",
    " fotos): ": " photos): ",
    " fotos. Desmarque alguma para trocar.": " photos. Unmark one to swap.",
    "As fotos desta galeria são protegidas pelo fotógrafo.": "The photos in this gallery are protected by the photographer.",
    "Baixar esta foto": "Download this photo",
    "Baixar": "Download",
    "Comentário para o fotógrafo (ex.: clarear, recortar, preto e branco)": "Note for the photographer (e.g. brighten, crop, black and white)",
    "Comentário para o fotógrafo": "Note for the photographer",
    "Copiado!": "Copied!",
    "Copiar": "Copy",
    "Copie o código abaixo e envie para o fotógrafo por WhatsApp ou e-mail. Ele traz as suas favoritas e comentários.": "Copy the code below and send it to the photographer by WhatsApp or email. It carries your favorites and notes.",
    "Digite a senha que o fotógrafo enviou.": "Type the password the photographer sent you.",
    "Entrar": "Enter",
    "Enviar minha seleção": "Send my selection",
    "Enviar por WhatsApp": "Send by WhatsApp",
    "Enviar por e-mail": "Send by email",
    "Esta galeria expirou. Fale com o fotógrafo para reabrir.": "This gallery has expired. Ask the photographer to reopen it.",
    "Favoritar ": "Favorite ",
    "Fechar (Esc)": "Close (Esc)",
    "Fechar": "Close",
    "Foto ampliada": "Enlarged photo",
    "Foto anterior": "Previous photo",
    "Galeria feita com NORVA Pro": "Gallery made with NORVA Pro",
    "Gera a sua seleção para enviar ao fotógrafo": "Creates your selection to send to the photographer",
    "Marcar como favorita": "Mark as favorite",
    "Minha seleção da galeria \"": "My selection from the gallery \"",
    "Mostrar só as fotos que você marcou": "Show only the photos you marked",
    "Próxima foto": "Next photo",
    "Selecione o código e copie.": "Select the code and copy it.",
    "Seleção: ": "Selection: ",
    "Senha da galeria": "Gallery password",
    "Senha incorreta.": "Wrong password.",
    "Sua seleção": "Your selection",
    "Só favoritas": "Favorites only",
    "Você pode escolher até ": "You can pick up to ",
    "Voltar": "Back",
    " Favoritar": " Favorite",
    " Favorita": " Favorite",
    "Galeria": "Gallery",
  },
}

/** Troca os textos fixos do modelo (só os literais entre aspas simples) pelo idioma pedido. */
export function localizeGallery(html: string, lang: 'pt' | 'es' | 'en'): string {
  if (lang === 'pt') return html
  const t = GALLERY_TEXT[lang]
  return html.replace(/'([^'\n]*)'/g, (m, s: string) => (s in t ? `'${t[s].replace(/'/g, "\\'")}'` : m)).replace('<html lang="pt-BR">', `<html lang="${lang}">`)
}

export function galleryText(s: string, lang: 'pt' | 'es' | 'en'): string {
  return lang === 'pt' ? s : (GALLERY_TEXT[lang][s] ?? s)
}

/** Página da galeria, autocontida (estilos e script embutidos, sem nada de fora). */
export async function galleryHtml(id: string, opt: GalleryOptions, photos: GalleryPhoto[]): Promise<string> {
  const lang = opt.lang ?? 'pt'
  const data = {
    id,
    title: opt.title || galleryText('Galeria', lang),
    studio: opt.studio,
    message: opt.message === DEFAULT_GALLERY.message ? galleryText(opt.message, lang) : opt.message,
    pass: opt.password ? await sha256Hex(`${id}:${opt.password}`) : '',
    expires: opt.expires,
    max: opt.maxFavorites,
    download: opt.allowDownload,
    photos: photos.map((p) => [p.id, p.file, p.name]),
  }
  const json = JSON.stringify(data).replace(/</g, '\\u003c')
  const page = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>\u0000T</title>
<style>
*{box-sizing:border-box}html,body{margin:0;background:#0b1012;color:#f7f5ef;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header{padding:48px 20px 24px;text-align:center}h1{font-weight:600;font-size:clamp(26px,5vw,44px);margin:0 0 6px;letter-spacing:-.01em}
.studio{color:#a3b1ae;letter-spacing:.18em;text-transform:uppercase;font-size:12px}.msg{max-width:560px;margin:14px auto 0;color:#d9e0de}
.bar{position:sticky;top:0;z-index:5;display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap;padding:10px 14px;background:rgba(11,16,18,.88);backdrop-filter:blur(12px);border-bottom:1px solid #1c3035}
button{font:inherit;color:inherit;cursor:pointer;border-radius:999px;border:1px solid #244047;background:#15282c;padding:8px 16px;min-height:40px}
button.on{background:#a8f0d0;color:#12353b;border-color:transparent}button.primary{background:#a8f0d0;color:#0d2a2f;border-color:transparent;font-weight:600}
.count{color:#a3b1ae}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(46vw,260px),1fr));gap:8px;padding:12px;max-width:1500px;margin:0 auto}
figure{margin:0;position:relative;aspect-ratio:3/2;background:#142124;border-radius:6px;overflow:hidden;cursor:zoom-in}
figure .ph{position:absolute;inset:0;background:center/cover no-repeat;transition:transform .3s}figure:hover .ph{transform:scale(1.02)}
.heart{position:absolute;right:8px;bottom:8px;width:40px;height:40px;min-height:0;padding:0;border-radius:50%;display:grid;place-items:center;background:rgba(0,0,0,.45);border:0;font-size:20px;line-height:1}
.heart.on{background:#a8f0d0;color:#12353b}button svg{vertical-align:-4px}.on svg{fill:currentColor}.noted::after{content:"";background:rgba(0,0,0,.5) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z'/%3E%3C/svg%3E") center/14px no-repeat;position:absolute;left:10px;bottom:10px;font-size:14px;background:rgba(0,0,0,.5);border-radius:50%;width:26px;height:26px;display:grid;place-items:center}
.lb{position:fixed;inset:0;z-index:10;background:rgba(6,8,10,.96);display:none;flex-direction:column}.lb.open{display:flex}
.lb .img{flex:1;min-height:0;margin:8px;background:center/contain no-repeat}
.lb .tools{display:flex;gap:8px;align-items:center;justify-content:center;flex-wrap:wrap;padding:10px}
.lb textarea{width:min(560px,92vw);min-height:44px;background:#111719;color:inherit;border:1px solid #244047;border-radius:12px;padding:10px;font:inherit}
.nav{position:absolute;top:50%;transform:translateY(-50%);width:48px;height:48px;padding:0;border-radius:50%;background:rgba(0,0,0,.5)}.prev{left:10px}.next{right:10px}
.gate{position:fixed;inset:0;display:grid;place-items:center;background:#0b1012;z-index:20}.gate form{display:flex;flex-direction:column;gap:12px;width:min(340px,88vw);text-align:center}
.gate input{min-height:44px;border-radius:12px;border:1px solid #244047;background:#111719;color:inherit;padding:0 12px;font:inherit}
.send{position:fixed;inset:0;z-index:30;background:rgba(6,8,10,.9);display:none;place-items:center}.send.open{display:grid}
.card{background:#132226;border:1px solid #21383d;border-radius:18px;padding:22px;width:min(560px,92vw);display:flex;flex-direction:column;gap:12px}
.card code{display:block;word-break:break-all;background:#0a0f10;border-radius:10px;padding:10px;font-size:12px;max-height:120px;overflow:auto;color:#a8f0d0}
.row{display:flex;gap:8px;flex-wrap:wrap}.protect,.protect *{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-user-drag:none}.protect textarea{-webkit-user-select:text;user-select:text}.toast{position:fixed;left:50%;top:20px;transform:translateX(-50%);background:#12353b;border:1px solid #244047;border-radius:999px;padding:10px 18px;z-index:40;font-size:13px;opacity:0;transition:opacity .2s;pointer-events:none}.toast.on{opacity:1}@media print{body{display:none!important}}.muted{color:#a3b1ae;font-size:13px}footer{text-align:center;color:#7f8f8d;font-size:12px;padding:30px}
</style>
</head>
<body>
<div id="app"></div>
<script id="data" type="application/json">\u0000D</script>
<script>
(function(){
var D=JSON.parse(document.getElementById('data').textContent);
var KEY='lys-galeria:'+D.id;var st={fav:{},notes:{}};try{st=Object.assign(st,JSON.parse(localStorage.getItem(KEY)||'{}'))}catch(e){}
function save(){localStorage.setItem(KEY,JSON.stringify(st))}
var app=document.getElementById('app');
var ICON={heart:'<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',left:'<path d="m15 18-6-6 6-6"/>',right:'<path d="m9 18 6-6-6-6"/>'};
function ic(n){var s=document.createElementNS('http://www.w3.org/2000/svg','svg');var at={viewBox:'0 0 24 24',width:'20',height:'20',fill:'none',stroke:'currentColor','stroke-width':'2','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'};for(var k in at)s.setAttribute(k,at[k]);s.innerHTML=ICON[n];return s}
function el(t,a,c){var e=document.createElement(t);if(a)for(var k in a){if(k==='text')e.textContent=a[k];else if(k.slice(0,2)==='on')e.addEventListener(k.slice(2),a[k]);else e.setAttribute(k,a[k])}(c||[]).forEach(function(x){e.appendChild(x)});return e}
if(D.expires&&new Date(D.expires+'T23:59:59')<new Date()){app.appendChild(el('div',{class:'gate'},[el('div',{},[el('h1',{text:D.title}),el('p',{class:'muted',text:'Esta galeria expirou. Fale com o fotógrafo para reabrir.'})])]));return}
function sha(s){return crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)).then(function(h){return Array.from(new Uint8Array(h)).map(function(b){return b.toString(16).padStart(2,'0')}).join('')})}
if(D.pass&&sessionStorage.getItem(KEY+':ok')!=='1'){
  var inp=el('input',{type:'password',placeholder:'Senha da galeria','aria-label':'Senha da galeria',autofocus:''});var err=el('p',{class:'muted'});
  var f=el('form',{onsubmit:function(e){e.preventDefault();sha(D.id+':'+inp.value).then(function(h){if(h===D.pass){sessionStorage.setItem(KEY+':ok','1');gate.remove();start()}else err.textContent='Senha incorreta.'})}},[el('h1',{text:D.title}),el('p',{class:'muted',text:'Digite a senha que o fotógrafo enviou.'}),inp,el('button',{class:'primary',type:'submit',text:'Entrar'}),err]);
  var gate=el('div',{class:'gate'},[f]);app.appendChild(gate);return}
if(!D.download){
  document.documentElement.classList.add('protect');
  var tt=document.createElement('div');tt.className='toast';tt.textContent='As fotos desta galeria são protegidas pelo fotógrafo.';document.body.appendChild(tt);var tth;
  var warn=function(e){e.preventDefault();tt.classList.add('on');clearTimeout(tth);tth=setTimeout(function(){tt.classList.remove('on')},1800)};
  document.addEventListener('contextmenu',function(e){if(e.target.tagName!=='TEXTAREA')warn(e)});
  document.addEventListener('dragstart',warn);
  document.addEventListener('keydown',function(e){var k=(e.key||'').toLowerCase();if((e.ctrlKey||e.metaKey)&&(k==='s'||k==='p'||k==='u'))warn(e)});
}
start();
function start(){
var only=false,cur=-1;
var count=el('span',{class:'count'});
var onlyBtn=el('button',{title:'Mostrar só as fotos que você marcou',onclick:function(){only=!only;onlyBtn.classList.toggle('on',only);render()}},[document.createTextNode('Só favoritas')]);
var sendBtn=el('button',{class:'primary',title:'Gera a sua seleção para enviar ao fotógrafo',onclick:openSend},[document.createTextNode('Enviar minha seleção')]);
app.appendChild(el('header',{},[el('div',{class:'studio',text:D.studio||''}),el('h1',{text:D.title}),el('p',{class:'msg',text:D.message||''})]));
app.appendChild(el('div',{class:'bar'},[count,onlyBtn,sendBtn]));
var grid=el('main');app.appendChild(grid);
var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){var f=e.target;f._ph.style.backgroundImage='url("'+f._src+'")';io.unobserve(f)}})},{rootMargin:'600px'});
app.appendChild(el('footer',{text:'Galeria feita com NORVA Pro'}));
var figs=D.photos.map(function(p,i){
  var h=el('button',{class:'heart','aria-label':'Favoritar '+p[2],title:'Marcar como favorita',onclick:function(e){e.stopPropagation();toggle(p[0])}},[ic('heart')]);
  var ph=el('div',{class:'ph',role:'img','aria-label':p[2]});var f=el('figure',{onclick:function(){openLb(i)}},[ph,h]);f._h=h;f._id=p[0];f._ph=ph;f._src=p[1];grid.appendChild(f);io.observe(f);return f});
function nfav(){return Object.keys(st.fav).filter(function(k){return st.fav[k]}).length}
function toggle(id){if(!st.fav[id]&&D.max&&nfav()>=D.max){alert('Você pode escolher até '+D.max+' fotos. Desmarque alguma para trocar.');return}st.fav[id]=!st.fav[id];save();render()}
function render(){figs.forEach(function(f){var on=!!st.fav[f._id];f._h.classList.toggle('on',on);f.classList.toggle('noted',!!st.notes[f._id]);f.style.display=only&&!on?'none':''});
  count.textContent=nfav()+(D.max?' de '+D.max:'')+' favoritas · '+D.photos.length+' fotos';if(cur>=0)lbSync()}
var lbImg=el('div',{class:'img',role:'img'});var lbHT=document.createTextNode('');var lbHeart=el('button',{title:'Marcar como favorita',onclick:function(){toggle(D.photos[cur][0])}},[ic('heart'),lbHT]);
var note=el('textarea',{placeholder:'Comentário para o fotógrafo (ex.: clarear, recortar, preto e branco)','aria-label':'Comentário para o fotógrafo',oninput:function(){var id=D.photos[cur][0];if(note.value.trim())st.notes[id]=note.value;else delete st.notes[id];save()}});
var dl=el('a',{class:'muted',download:'',title:'Baixar esta foto'},[document.createTextNode('Baixar')]);
var lb=el('div',{class:'lb',role:'dialog','aria-label':'Foto ampliada'},[lbImg,
  el('button',{class:'nav prev','aria-label':'Foto anterior',onclick:function(){go(-1)}},[ic('left')]),el('button',{class:'nav next','aria-label':'Próxima foto',onclick:function(){go(1)}},[ic('right')]),
  el('div',{class:'tools'},[lbHeart,note].concat(D.download?[dl]:[]).concat([el('button',{title:'Fechar (Esc)',onclick:closeLb},[document.createTextNode('Fechar')])]))]);
app.appendChild(lb);
function lbSync(){var p=D.photos[cur];lbImg.style.backgroundImage='url("'+p[1]+'")';lbImg.setAttribute('aria-label',p[2]);dl.setAttribute('download',p[2]);var on=!!st.fav[p[0]];lbHT.textContent=on?' Favorita':' Favoritar';lbHeart.classList.toggle('on',on);if(document.activeElement!==note)note.value=st.notes[p[0]]||'';dl.href=p[1]}
function openLb(i){cur=i;lb.classList.add('open');lbSync()}function closeLb(){cur=-1;lb.classList.remove('open')}
function go(d){var n=D.photos.length;for(var k=1;k<=n;k++){var j=(cur+d*k+n)%n;if(!only||st.fav[D.photos[j][0]]){cur=j;break}}lbSync()}
document.addEventListener('keydown',function(e){if(cur<0||e.target===note)return;if(e.key==='ArrowRight')go(1);else if(e.key==='ArrowLeft')go(-1);else if(e.key==='Escape')closeLb();else if(e.key===' '||e.key==='f'){e.preventDefault();toggle(D.photos[cur][0])}});
var code=el('code');var copied=el('span',{class:'muted'});
var send=el('div',{class:'send'},[el('div',{class:'card'},[el('h2',{text:'Sua seleção'}),el('p',{class:'muted',text:'Copie o código abaixo e envie para o fotógrafo por WhatsApp ou e-mail. Ele traz as suas favoritas e comentários.'}),code,
  el('div',{class:'row'},[el('button',{class:'primary',onclick:function(){navigator.clipboard.writeText(msg()).then(function(){copied.textContent='Copiado!'},function(){copied.textContent='Selecione o código e copie.'})}},[document.createTextNode('Copiar')]),
    el('button',{onclick:function(){window.open('https://wa.me/?text='+encodeURIComponent(msg()),'_blank')}},[document.createTextNode('Enviar por WhatsApp')]),
    el('button',{onclick:function(){location.href='mailto:?subject='+encodeURIComponent('Seleção: '+D.title)+'&body='+encodeURIComponent(msg())}},[document.createTextNode('Enviar por e-mail')]),
    el('button',{onclick:function(){send.classList.remove('open')}},[document.createTextNode('Voltar')])]),copied])]);
var gp=location.pathname.split('/');if(gp.length===4&&gp[1]==='g'&&gp[3]===''&&location.protocol.indexOf('http')===0){
  // Galeria servida pelo programa do fotógrafo: a seleção vai direto, sem copiar código.
  var direct=el('button',{class:'primary',onclick:function(){direct.disabled=true;copied.textContent='Enviando...';
    fetch('selecao',{method:'POST',headers:{'Content-Type':'text/plain'},body:msg()}).then(function(r){if(!r.ok)throw 0;copied.textContent='Enviada! O fotógrafo já recebeu a sua seleção.'},function(){throw 0}).catch(function(){copied.textContent='Não foi possível enviar agora. Copie o código e mande por mensagem.'}).then(function(){direct.disabled=false})}},[document.createTextNode('Enviar direto ao fotógrafo')]);
  send.querySelector('.row').insertBefore(direct,send.querySelector('.row').firstChild)}
app.appendChild(send);
function selCode(){var fav=Object.keys(st.fav).filter(function(k){return st.fav[k]});var notes={};Object.keys(st.notes).forEach(function(k){notes[k]=st.notes[k]});
  var j=JSON.stringify({g:D.id,fav:fav,notes:notes});return 'NORVA-SELECAO:'+btoa(String.fromCharCode.apply(null,Array.from(new TextEncoder().encode(j))))}
function msg(){return 'Minha seleção da galeria "'+D.title+'" ('+nfav()+' fotos): '+selCode()}
function openSend(){code.textContent=selCode();copied.textContent='';send.classList.add('open')}
render()}
})();
</script>
</body>
</html>`
  return localizeGallery(page, lang).replace('\u0000T', () => esc(data.title)).replace('\u0000D', () => json)
}

/**
 * Aplica a seleção do cliente no catálogo: marca as favoritas (e, se pedido, como escolhidas)
 * e guarda os comentários. Devolve quantas fotos foram encontradas.
 */
export function applySelection(assets: AssetMeta[], sel: Selection, markPick: boolean): { assets: AssetMeta[]; found: number; missing: number } {
  const fav = new Set(sel.fav)
  const noted = new Set(Object.keys(sel.notes))
  const known = new Set<string>()
  const at = Date.now()
  const next = assets.map((a) => {
    const sid = shortId(a)
    if (!fav.has(sid) && !noted.has(sid)) {
      // Fotos desta galeria que o cliente não marcou perdem a marca anterior.
      return a.client?.gallery === sel.g ? { ...a, client: { ...a.client, fav: false, note: undefined, at } } : a
    }
    known.add(sid)
    return {
      ...a,
      flag: markPick && fav.has(sid) ? ('pick' as const) : a.flag,
      client: { gallery: sel.g, fav: fav.has(sid), note: sel.notes[sid], at },
    }
  })
  const missing = [...fav].filter((id) => !known.has(id)).length
  return { assets: next, found: known.size, missing }
}

/** Envolve o destino da exportação: guarda as fotos e, no fim, grava o index.html da galeria. */
export function gallerySink(inner: ExportSink, id: string, opt: GalleryOptions): ExportSink & { photos: GalleryPhoto[] } {
  const photos: GalleryPhoto[] = []
  return {
    label: inner.label,
    photos,
    async write(name, data, asset) {
      if (opt.embed) {
        if (asset) photos.push({ id: shortId(asset), file: await dataUrl(data), name: asset.name })
        return
      }
      await inner.write(name, data, asset)
      if (asset) photos.push({ id: shortId(asset), file: encodeURIComponent(name), name: asset.name })
    },
    async close() {
      if (photos.length) await inner.write('index.html', new Blob([await galleryHtml(id, opt, photos)], { type: 'text/html' }))
      await inner.close()
    },
  }
}

/** Foto como data URL, convertida em blocos (sem estourar a pilha em arquivos grandes). */
async function dataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${blob.type || 'image/jpeg'};base64,${btoa(bin)}`
}
