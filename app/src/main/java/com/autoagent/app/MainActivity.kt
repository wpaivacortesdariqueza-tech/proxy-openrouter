package com.autoagent.app

import android.app.Activity
import android.app.AlarmManager
import android.app.PendingIntent
import android.app.TimePickerDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.widget.*
import java.util.Calendar

class MainActivity : Activity() {
    private data class Target(val label: String, val packageName: String)
    private val targets = mutableListOf<Target>()
    private lateinit var appPicker: Spinner
    private lateinit var timeLabel: TextView
    private lateinit var message: EditText
    private var hour = 6
    private var minute = 30

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(24, 32, 24, 24)
        }
        root.addView(TextView(this).apply { text = "AUTO AGENT"; textSize = 26f })
        root.addView(TextView(this).apply {
            text = "Agende uma tarefa para abrir o aplicativo e preparar sua mensagem."
            textSize = 15f
        })
        root.addView(label("1. Aplicativo"))
        appPicker = Spinner(this)
        loadTargets()
        root.addView(appPicker)
        root.addView(label("2. Horário"))
        timeLabel = TextView(this).apply { textSize = 18f; text = timeText() }
        root.addView(Button(this).apply {
            text = "Escolher horário"
            setOnClickListener {
                TimePickerDialog(this@MainActivity, { _, h, m ->
                    hour = h; minute = m; timeLabel.text = timeText()
                }, hour, minute, true).show()
            }
        })
        root.addView(timeLabel)
        root.addView(label("3. Mensagem / prompt"))
        message = EditText(this).apply {
            hint = "Escreva o que o Auto Agent deve preparar..."
            minLines = 4
            gravity = android.view.Gravity.TOP
        }
        root.addView(message)
        root.addView(Button(this).apply {
            text = "AGENDAR TAREFA"
            setOnClickListener { scheduleTask() }
        })
        val incoming = intent.getStringExtra("task_message")
        if (!incoming.isNullOrBlank()) {
            message.setText(incoming)
            root.addView(Button(this).apply {
                text = "COPIAR MENSAGEM E ABRIR APP"
                setOnClickListener { copyAndOpen(incoming, intent.getStringExtra("target_package")) }
            })
        }
        root.addView(TextView(this).apply {
            text = "Sem API. O Android mostrará uma notificação no horário. Você confirma antes de enviar qualquer mensagem."
            textSize = 12f
        })
        setContentView(ScrollView(this).apply { addView(root) })
        requestNotificationPermission()
    }

    private fun label(value: String) = TextView(this).apply {
        text = value; textSize = 17f; setPadding(0, 22, 0, 8)
    }

    private fun timeText() = "Horário selecionado: %02d:%02d".format(hour, minute)

    private fun loadTargets() {
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val apps = packageManager.queryIntentActivities(intent, PackageManager.MATCH_ALL)
            .map { Target(it.loadLabel(packageManager).toString(), it.activityInfo.packageName) }
            .distinctBy { it.packageName }
            .sortedBy { it.label.lowercase() }
        targets.clear(); targets.addAll(apps)
        appPicker.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, targets.map { it.label })
    }

    private fun scheduleTask() {
        if (targets.isEmpty()) { toast("Nenhum aplicativo encontrado."); return }
        val text = message.text.toString().trim()
        if (text.isEmpty()) { toast("Digite uma mensagem primeiro."); return }
        val selected = targets.getOrNull(appPicker.selectedItemPosition) ?: return
        val now = Calendar.getInstance()
        val runAt = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, hour); set(Calendar.MINUTE, minute); set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
            if (timeInMillis <= now.timeInMillis) add(Calendar.DAY_OF_YEAR, 1)
        }
        val alarmIntent = Intent(this, ReminderReceiver::class.java).apply {
            putExtra("task_message", text)
            putExtra("target_package", selected.packageName)
            putExtra("target_label", selected.label)
        }
        val pending = PendingIntent.getBroadcast(
            this, (System.currentTimeMillis() % Int.MAX_VALUE).toInt(), alarmIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val alarms = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, runAt.timeInMillis, pending)
        toast("Tarefa agendada para ${timeText().removePrefix("Horário selecionado: ")}.")
    }

    private fun copyAndOpen(text: String, packageName: String?) {
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("Auto Agent", text))
        if (packageName != null) {
            val launch = packageManager.getLaunchIntentForPackage(packageName)
            if (launch != null) startActivity(launch) else toast("Aplicativo não encontrado.")
        }
        toast("Mensagem copiada. Revise antes de enviar.")
    }

    private fun requestNotificationPermission() {
        if (android.os.Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 10)
    }

    private fun toast(value: String) = Toast.makeText(this, value, Toast.LENGTH_LONG).show()
}
