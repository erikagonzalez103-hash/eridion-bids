window.initPage=function(){

(function(){var b=document.getElementById('totop');function u(){b.hidden=window.scrollY<600;}window.addEventListener('scroll',u,{passive:true});u();b.addEventListener('click',function(){window.scrollTo(0,0);document.querySelector('header').setAttribute('tabindex','-1');document.querySelector('header').focus({preventScroll:true});});})();
document.querySelectorAll('.src').forEach(function(b){b.addEventListener('click',function(){var x=document.getElementById(b.getAttribute('aria-controls'));x.hidden=!x.hidden;b.setAttribute('aria-expanded',String(!x.hidden));});});
document.getElementById('theme').addEventListener('click',function(){var r=document.documentElement;var dark=r.getAttribute('data-theme')==='dark'||(!r.getAttribute('data-theme')&&matchMedia('(prefers-color-scheme: dark)').matches);r.setAttribute('data-theme',dark?'light':'dark');});
(function(){var tabs=document.querySelectorAll('#floors button');var dets=document.querySelectorAll('nav details');
function show(n){tabs.forEach(function(t){t.setAttribute('aria-selected',t.dataset.pane==n?'true':'false');});for(var i=1;i<=3;i++){document.getElementById('pane'+i).hidden=(i!=n);}if(dets[n-1])dets[n-1].open=true;}
function reveal(id){var el=id&&document.getElementById(id);if(!el)return;if(el.classList.contains('doc'))el.open=true;var p=el.closest('.pane');if(p&&p.hidden)show(p.id.slice(4));}
tabs.forEach(function(t){t.addEventListener('click',function(){show(t.dataset.pane);var bar=document.getElementById('floors');if(bar.getBoundingClientRect().top<0)bar.scrollIntoView();});});
document.addEventListener('click',function(e){var a=e.target.closest('a[href^="#"]');if(a)reveal(a.getAttribute('href').slice(1));});
window.addEventListener('hashchange',function(){reveal(location.hash.slice(1));});
if(location.hash){reveal(location.hash.slice(1));var t=document.getElementById(location.hash.slice(1));if(t)t.scrollIntoView();}})();
};
