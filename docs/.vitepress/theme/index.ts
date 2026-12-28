import DefaultTheme from 'vitepress/theme';
import type { Theme } from 'vitepress';
import YamlPlayground from './YamlPlayground.vue';

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('YamlPlayground', YamlPlayground);
  },
} satisfies Theme;
