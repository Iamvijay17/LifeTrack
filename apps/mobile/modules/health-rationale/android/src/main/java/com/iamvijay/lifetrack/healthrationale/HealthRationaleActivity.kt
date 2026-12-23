package com.iamvijay.lifetrack.healthrationale

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * Why LifeTrack asks for health data. Android opens this from the Health Connect permission dialog and from the system's privacy settings, so it is a plain
 * page of its own: it shows no personal data, starts no JavaScript, and never opens the app behind its lock.
 */
class HealthRationaleActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val pad = (24 * resources.displayMetrics.density).toInt()
    val column = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(pad, pad, pad, pad)
    }
    column.addView(TextView(this).apply {
      setText(R.string.health_rationale_title)
      textSize = 24f
      if (Build.VERSION.SDK_INT >= 28) isAccessibilityHeading = true
    })
    column.addView(TextView(this).apply {
      setText(R.string.health_rationale_body)
      textSize = 16f
      setLineSpacing(0f, 1.2f)
      setPadding(0, pad / 2, 0, pad / 2)
    })
    val web = getString(R.string.health_rationale_web_url)
    if (web.isNotEmpty()) column.addView(button(R.string.health_rationale_policy) { open("$web/privacy") })
    column.addView(button(R.string.health_rationale_close) { finish() })
    // fitsSystemWindows keeps the text clear of the status and navigation bars, which apps draw behind since Android 15.
    setContentView(ScrollView(this).apply {
      fitsSystemWindows = true
      addView(column)
    })
  }

  private fun button(text: Int, onClick: () -> Unit) = Button(this).apply {
    setText(text)
    isAllCaps = false
    setOnClickListener { onClick() }
  }

  private fun open(url: String) {
    try {
      startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
    } catch (_: ActivityNotFoundException) {
      // No browser on this phone: the page above already says what matters.
    }
  }
}
