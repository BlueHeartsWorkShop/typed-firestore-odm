import DefaultTheme from 'vitepress/theme';
import type { Theme } from 'vitepress';
import './custom.css';
import './diagrams.css';
import YamlPlayground from './YamlPlayground.vue';
import InstallCommand from './InstallCommand.vue';
import HomeShowcase from './HomeShowcase.vue';
import ArchitectureExplorer from './ArchitectureExplorer.vue';
import ArchitectureDiagram from './ArchitectureDiagram.vue';
import GuideDiagram from './GuideDiagram.vue';
import ManualDiagram from './ManualDiagram.vue';
import ReferenceDiagram from './ReferenceDiagram.vue';

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('YamlPlayground', YamlPlayground);
    app.component('InstallCommand', InstallCommand);
    app.component('HomeShowcase', HomeShowcase);
    app.component('ArchitectureExplorer', ArchitectureExplorer);
    app.component('ArchitectureDiagram', ArchitectureDiagram);
    app.component('GuideDiagram', GuideDiagram);
    app.component('ManualDiagram', ManualDiagram);
    app.component('ReferenceDiagram', ReferenceDiagram);
  },
} satisfies Theme;
