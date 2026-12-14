# Publicação do guia e do Kit Blindagem

O catálogo público em `src/shared/guides.json` define títulos, ordem, minutos e slugs permitidos. Cada slug corresponde a um arquivo em `src/web/content/mdx/`. Ao incluir um texto, atualize ambos. A SPA busca o conteúdo em `GET /api/content/:slug`. Os módulos exigem LITE ou PRO efetivo. O kit exige a compra específica, inclusive para PRO.

## Desenvolvimento local

Na raiz do projeto, com as dependências instaladas e o Better Auth configurado no ambiente local, execute em ordem.

```sh
npm run build
npm run db:migrate:local
npm run content:upload:local
npm run dev:worker -- --port 8796
```

O upload local recompila o MDX e usa o R2 do Miniflare. Repita o upload após editar um texto. Acesse a aplicação pelo Worker. Sem sessão, o módulo deve retornar 401. Uma sessão LITE sem kit deve receber 200 em `/api/content/modulo-01` e 403 em `/api/content/kit-bump-carne-leao`. Um objeto ausente retorna 404 para o comprador.

## Produção

Mantenha o bucket `imovelblindado-media` privado e restrinja a escrita à equipe de publicação. O navegador executa o JavaScript compilado com `run` do MDX, portanto publique apenas fontes revisadas: quem consegue gravar em `guides/content/*` ou `guides/kits/*` executa código no navegador de todo leitor pagante.

### CSP e avaliação dinâmica

O `run` do MDX cria a função com o construtor de `AsyncFunction`, que equivale a `eval`. O middleware [src/worker/middleware/csp.ts](../src/worker/middleware/csp.ts) aplica `Content-Security-Policy-Report-Only` (ou `Content-Security-Policy` quando `CSP_ENFORCE=true`) em todas as respostas HTML e libera `'unsafe-eval'` **exclusivamente** nas rotas `/app` e `/app/*`, mantendo as LPs SSR (`/`, `/saas`, artigos GEO) e o checkout sem `'unsafe-eval'`. Consulte [docs/csp.md](./csp.md) para detalhes de observação e promoção.

Mitigações já presentes no cliente (`src/web/content/loadGuide.ts`): a requisição é de mesma origem com cookie de sessão (`credentials: "same-origin"`), recusa redirecionamentos (`redirect: "error"`), ignora cache (`cache: "no-store"`) e só avalia respostas `200` com `Content-Type: text/javascript`. O endpoint responde `private, no-store`, aceita apenas slugs do catálogo `src/shared/guides.json` e lê chaves fixas no R2. O código compilado não tem `import`; os componentes vêm apenas de `guideComponents`.

1. Execute `npm run build`. Confira os oito objetos de `dist/content/manifest.json` e mantenha apenas `dist/web` como diretório de assets públicos.
2. Com o Wrangler autenticado na conta de destino, execute `npm run content:upload:remote`. O comando usa o manifesto do build e sobrescreve as chaves correspondentes. Interrompa a publicação se algum upload falhar.
3. Publique o Worker e os assets do mesmo build com `npx wrangler deploy`. O script `npm run deploy` recompila o projeto e não realiza upload para o R2. Confira os acessos no ambiente publicado e invalide eventuais caches dos antigos chunks públicos.

Para republicar um único objeto desse build, use a chave do manifesto.

```sh
npx wrangler r2 object put imovelblindado-media/guides/content/modulo-01.js --file dist/content/modulo-01.js --content-type "text/javascript; charset=utf-8" --remote
npx wrangler r2 object put imovelblindado-media/guides/kits/kit-bump-carne-leao.js --file dist/content/kit-bump-carne-leao.js --content-type "text/javascript; charset=utf-8" --remote
```
