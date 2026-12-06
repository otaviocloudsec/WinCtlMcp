# Instruções para Claude

Antes de trabalhar neste repositório, leia [`AGENTS.md`](AGENTS.md). Ele é a fonte de verdade compartilhada com o Codex e com outros agentes.

Regras rápidas:

- Confirme `git status --short --branch` antes de editar.
- Não use a mesma pasta de trabalho ao mesmo tempo que outro agente; prefira uma branch, clone ou worktree separado.
- Se houver alterações locais que não foram feitas por você, pare e peça orientação. Não sobrescreva nem reverta o trabalho de outra pessoa.
- Nunca presuma que um ZIP, texto colado ou resumo antigo representa o estado atual. Confira os arquivos e o histórico deste checkout.
- Trabalhe em uma branch própria. A `main` exige PR e o check `test-and-build`; não faça push direto nem force-push.
- Rode `npm test`, `npm run build` e as demais validações apropriadas antes de entregar.
- Antes do handoff, informe branch, commit, arquivos alterados, testes, limitações e próximo passo conforme o modelo de `AGENTS.md`.

Não crie regras diferentes das de `AGENTS.md`. Se instruções do pedido, do repositório e de um anexo entrarem em conflito, confirme o escopo com o usuário e preserve o estado real do checkout.

