// wpf-resx adapter — wire(): the framework wiring plan for a WPF app.
//
// WPF's i18n infrastructure is not a request loader and a provider mount — it is
// a compiled resx catalog, a designer class the XAML addresses via x:Static, per-
// culture satellite assemblies the runtime probes automatically, and ONE line of
// culture selection that must run before any UI is constructed. wire() returns
// the plan (WiredFileSet: files + patches + notes); the SKILL/CLI writes it.
//
// The honesty rule travels with the plan: the package manifest declares a
// language ONLY when the UI genuinely ships it (a declared language the UI
// cannot speak is a Store-facing lie).

import { emitResx } from './resx.mjs';

export function wire(ctx = {}) {
  const resxDir = ctx.resxDir || 'Properties';
  const resourceClass = ctx.resourceClass || 'Strings';
  const clrNamespace = ctx.clrNamespace || '<RootNamespace>.Properties';
  const locales = Array.isArray(ctx.locales) ? ctx.locales : [];
  const resxPath = `${resxDir}/${resourceClass}.resx`;

  const files = [
    {
      path: resxPath,
      contents: emitResx([]),
    },
    {
      path: `${resxDir}/CultureBootstrap.cs.snippet`,
      contents: [
        `// wpf-resx wiring — culture selection. Call ONCE, before ANY UI element is`,
        `// constructed (in WPF, before the first window/theme resource is touched —`,
        `// place it at the very top of the app's startup path).`,
        `//`,
        `// var culture = /* the saved UI-language preference, else CultureInfo.CurrentUICulture */;`,
        `// System.Threading.Thread.CurrentThread.CurrentUICulture = culture;`,
        `// System.Globalization.CultureInfo.DefaultThreadCurrentUICulture = culture;`,
        `//`,
        `// A changed preference takes effect on the next launch (x:Static binds once);`,
        `// say so next to the language picker rather than pretending it is live.`,
        ``,
      ].join('\n'),
    },
  ];

  const patches = [
    {
      file: `${resxDir}/${resourceClass}.cs`,
      kind: 'accessor-class',
      description:
        `x:Static needs a PUBLIC class named ${resourceClass} in ${clrNamespace}. \`extract\` writes it as ` +
        `${resxDir}/${resourceClass}.cs and writes it again on every run, so no csproj change is needed in an ` +
        `SDK-style project. Do not rely on PublicResXFileCodeGenerator: it is a Visual Studio design-time tool, ` +
        `and \`dotnet build\` and CI never run it. An old-style (non-SDK) project must add ` +
        `<Compile Include="${resxDir}\\${resourceClass}.cs" /> by hand. ` +
        `Per-culture files (${resourceClass}.<culture>.resx) need no entry: the SDK builds satellite assemblies from them.`,
    },
    {
      file: '<app startup>',
      kind: 'culture-bootstrap',
      description:
        'Apply the saved UI culture before any UI construction (see CultureBootstrap.cs.snippet). ' +
        'In apps with a load-bearing startup order, culture goes FIRST.',
    },
  ];

  const notes = [
    `x:Static references (${resourceClass}.Key) are compile-checked: a typo'd key is a build error, not a blank label.`,
    'Satellite assemblies land in <culture>/ subfolders of the output; MSIX packaging picks them up automatically.',
    'The package manifest declares a language ONLY when the UI genuinely ships it — listing languages need no manifest change at all.',
    locales.length
      ? `Per-culture catalogs to create once keys exist: ${locales.map((l) => `${resxDir}/${resourceClass}.${l}.resx`).join(', ')}.`
      : 'Pass locales to plan the per-culture catalog files.',
    'x:Static binds once at load — a language change applies on restart; the settings copy should say so.',
  ];

  return { files, patches, notes };
}

export default wire;
