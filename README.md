# Mausteam — Hub de Jogos Fan-Made & PC Ports

Hub desktop (Electron + React + TypeScript) pensado para organizar, instalar e tornar **100% portáteis** os saves, configurações e mods de jogos feitos por fãs e PC ports (como *Sonic Dream Team*, *Sonic Unleashed Recompiled*, *Ship of Harkinian*, *Sonic P-06*, *SM64 Coop DX*, entre outros).

## Recursos

- **Biblioteca Unificada**: adicione qualquer pasta local (ex.: `C:\Jogos\Sonic Dream Team`) com detecção automática de `.exe`, saves, configs e mods.
- **Cofre Centralizado (Vault) + Sync entre PCs**: aponte a pasta do Cofre para seu **Google Drive, OneDrive, Dropbox ou Syncthing**. Ao fechar qualquer jogo iniciado pelo Mausteam, um snapshot versionado de saves e configs é salvo automaticamente no Cofre. No PC novo, basta apontar para a mesma pasta e restaurar com 1 clique.
- **Pacotes Portáteis (`.maupack`)**: exporte saves, configs, perfil do jogo, `mods.lock.json` (e opcionalmente os arquivos físicos dos mods) em um único arquivo `.zip`/`.maupack`.
- **Gerenciador de Mods com Lockfile**: ative/desative mods sem apagar arquivos (usando `_mausteam_disabled`) e salve URLs/versões em `mods.lock.json`.
- **Catálogo & Instalador GitHub Releases**: baixe e atualize ports diretamente das GitHub Releases (ex.: `hedge-dev/UnleashedRecomp`) com backup automático pré-atualização e proteção contra sobrescrita de saves/configs/mods.

## Como rodar

```bash
npm install
npm run dev
```

## Scripts úteis

- `npm run dev` — inicia Vite + compila o processo principal do Electron e abre o app desktop.
- `npm run build` — gera o build de produção em `dist/` e `dist-electron/`.
- `npm run start` — faz build e inicia o Electron.
- `npm run typecheck` — verifica tipos TypeScript (frontend + backend Electron).
- `npm test` — executa os testes automatizados dos serviços de portabilidade, cofre, `.maupack` e mods.
