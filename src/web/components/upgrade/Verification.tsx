import { useEffect, useRef, useState } from "react"
import { mountVerification } from "@/lib/turnstile"

export function Verification({ onToken }: { onToken: (value: string) => void }) {
  const node = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    function fail() {
      if (controller.signal.aborted) return
      onToken("")
      setFailed(true)
    }
    mountVerification(node.current!, controller.signal, token => {
      setFailed(false)
      onToken(token)
    }, fail).catch(fail)
    return () => controller.abort()
  }, [onToken, retry])
  return <><div ref={node} />{failed && <p role="alert">Falha na verificação.{" "}
    <button type="button" className="min-h-11 underline" onClick={() => setRetry(n => n + 1)}>Tentar novamente</button>
  </p>}</>
}
