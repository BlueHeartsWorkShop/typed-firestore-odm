import DefaultTheme from 'vitepress/theme';
import type { Theme } from 'vitepress';
import './custom.css';
import YamlPlayground from './YamlPlayground.vue';
import InstallCommand from './InstallCommand.vue';
import HomeShowcase from './HomeShowcase.vue';

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('YamlPlayground', YamlPlayground);
    app.component('InstallCommand', InstallCommand);
    app.component('HomeShowcase', HomeShowcase);
  },
} satisfies Theme;
