declare module 'virtual:locale-routes-manifest' {
  export interface LocaleRoutesManifest {
    locales: string[];
    tools: Record<string, string[]>;
  }

  const manifest: LocaleRoutesManifest;
  export default manifest;
}
