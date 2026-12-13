package com.example.quan_ly_ticket.data.api

import android.content.Context
import com.chuckerteam.chucker.api.Chucker
import com.chuckerteam.chucker.api.ChuckerCollector
import com.chuckerteam.chucker.api.ChuckerInterceptor
import com.chuckerteam.chucker.api.RetentionManager
import com.example.quan_ly_ticket.BuildConfig

/** Debug-only entry point for Chucker. Release uses Chucker's no-op artifact. */
object ApiInspector {
    fun interceptor(context: Context): ChuckerInterceptor {
        val collector = ChuckerCollector(
            context = context.applicationContext,
            showNotification = false,
            retentionPeriod = RetentionManager.Period.ONE_HOUR
        )
        return ChuckerInterceptor.Builder(context.applicationContext)
            .collector(collector)
            .maxContentLength(0L)
            .redactHeaders("Authorization", "Cookie", "Set-Cookie")
            .skipPaths(Regex("/api/lab/sync"))
            .createShortcut(false)
            .build()
    }

    fun open(context: Context) {
        if (BuildConfig.DEBUG) context.startActivity(Chucker.getLaunchIntent(context))
    }
}
