/* Sets light/dark mode before the page draws, so it doesn't flash. */
try{var t=localStorage.getItem('hf-theme')||'auto';document.documentElement.setAttribute('data-theme',t==='dark'||(t==='auto'&&matchMedia('(prefers-color-scheme: dark)').matches)?'dark':'light')}catch(e){}
