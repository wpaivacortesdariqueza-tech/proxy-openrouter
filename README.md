# Auto Agent (Android)

Aplicativo Android nativo, sem API externa, para preparar tarefas agendadas.

## MVP atual
- Seleção de aplicativos instalados com ícone de inicialização.
- Agendamento diário único por tarefa usando AlarmManager.
- Notificação no horário escolhido.
- Ao tocar na notificação, o app mostra a mensagem, copia para a área de transferência e abre o aplicativo escolhido.
- O usuário revisa e confirma qualquer envio manualmente.

## Limitações desta primeira versão
- Não envia mensagens automaticamente.
- Alarmes podem sofrer atrasos conforme as políticas de economia de bateria do Android.
- Tarefas ainda não são restauradas após reinicialização; isso será implementado com o módulo de persistência.
- Não usa API nem serviço em nuvem.

## Build
O workflow GitHub Actions em `.github/workflows/android.yml` compila o APK debug e publica o APK como artefato.
