import { useEffect, useState } from "react"

export function useResource<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    load(signal).then(
      value => { if (!signal.aborted) setData(value) },
      () => { if (!signal.aborted) setFailed(true) },
    )
    return () => controller.abort()
  }, [load, attempt])
  function retry() {
    setFailed(false)
    setAttempt(n => n + 1)
  }
  return { data, setData, failed, retry }
}
