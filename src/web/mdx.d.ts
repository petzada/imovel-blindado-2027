declare module "*.mdx" {
  import type { ComponentType } from "react";

  export interface MDXProps {
    components?: Record<string, ComponentType<Record<string, unknown>>>;
  }

  const MDXContent: ComponentType<MDXProps>;
  export default MDXContent;
}
