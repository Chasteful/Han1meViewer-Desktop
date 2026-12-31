declare module "virtual:material-symbols" {
  export interface MaterialSymbolGlyph {
    viewBox: string;
    outlined: string;
    filled: string;
  }

  export const icons: Record<string, MaterialSymbolGlyph>;
}
