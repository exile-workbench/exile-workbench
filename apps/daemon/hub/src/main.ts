// The Hub page's entry: the token is read before anything mounts, then the shell mounts on #app.
import { createApp } from 'vue';
import App from './App.vue';
import { readToken } from './shell/token.ts';
import './styles.css';

readToken(document);
createApp(App).mount('#app');
