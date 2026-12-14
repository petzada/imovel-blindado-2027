declare module "*.mdx" {
  import type { ComponentType } from "react"
  import type { MDXComponents } from "mdx/types"

  export interface MDXProps {
    components?: MDXComponents
  }

  const MDXContent: ComponentType<MDXProps>
  export default MDXContent
}
