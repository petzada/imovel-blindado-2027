import { useEffect, useRef, useState } from "react"
import { mountVerification } from "@/lib/turnstile"

export function Verification({ onToken }: { onToken: (value: string) => void }) {
  const node = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState("")
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    function fail(error?: unknown) {
      if (controller.signal.aborted) return
      onToken("")
      setFailed(error instanceof Error && error.message === "Chave do Turnstile ausente"
        ? "Verificação indisponível. A chave do site não foi configurada." : "Falha na verificação.")
    }
    mountVerification(node.current!, controller.signal, token => {
      setFailed("")
      onToken(token)
    }, fail).catch(fail)
    return () => controller.abort()
  }, [onToken, retry])
  return <><div ref={node} />{failed && <p role="alert">{failed}{" "}
    <button type="button" className="min-h-11 underline" onClick={() => { setFailed(""); setRetry(n => n + 1) }}>Tentar novamente</button>
  </p>}</>
}
