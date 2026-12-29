package com.iamvijay.lifetrack.sendonce

import android.app.Application
import android.content.Context
import com.facebook.react.modules.network.OkHttpClientProvider
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

/**
 * Found by Expo's autolinking through its name (`…Package.kt`). Runs when the app's process starts, before any JavaScript, so it also covers the widget and
 * background work. Both kinds of fetch (React Native's and Expo's, which is the global one) get their client from OkHttpClientProvider.
 */
class SendOncePackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
    listOf(object : ApplicationLifecycleListener {
      override fun onCreate(application: Application) {
        OkHttpClientProvider.setOkHttpClientFactory {
          OkHttpClientProvider.createClientBuilder(application).addInterceptor(SendOnceInterceptor).build()
        }
      }
    })
}
