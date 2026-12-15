const scripts = new Map<string, Promise<void>>()

export function loadScript(src: string) {
  const existing = scripts.get(src)
  if (existing) return existing
  const ready = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script")
    script.src = src
    script.async = true
    const timeout = window.setTimeout(fail, 20000)
    script.onload = () => { clearTimeout(timeout); resolve() }
    script.onerror = fail
    function fail() {
      clearTimeout(timeout)
      scripts.delete(src)
      script.remove()
      reject(new Error("Script indisponível"))
    }
    document.head.append(script)
  })
  scripts.set(src, ready)
  return ready
}
