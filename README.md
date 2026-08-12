# Conectar WhatsApp por QR Code — Evolution API

Interface mínima para o cliente informar o token individual de uma instância Evolution e conectar o WhatsApp pelo QR Code.

## O que faz

1. O usuário informa o token/código da instância.
2. O backend localiza a instância usando `/instance/fetchInstances`.
3. Solicita o QR Code em `/instance/connect/:instanceName`.
4. Exibe o QR Code.
5. Consulta `/instance/connectionState/:instanceName` até o estado ser `open`.
6. Mostra "WhatsApp conectado".

Não usa a API Key global da Evolution. O token individual informado pelo usuário é usado somente para a própria instância.

## Configuração

Node.js 18 ou superior.

Linux/macOS:

```bash
export EVOLUTION_URL="https://sua-evolution-api.seudominio.com"
npm start
```

Windows PowerShell:

```powershell
$env:EVOLUTION_URL="https://sua-evolution-api.seudominio.com"
npm start
```

Abra `http://localhost:3000`.

## Render

Configure a variável de ambiente:

- `EVOLUTION_URL=https://endereco-da-sua-evolution`

Build Command:

```bash
npm install
```

Start Command:

```bash
npm start
```

O Render fornece automaticamente a variável `PORT` para o Web Service.
