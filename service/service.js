const dial = require("@patrickkfkan/peer-dial");
const express = require('express');
const cors = require('cors');
const uuid = require('uuid');
const app = express();

const corsOptions = {
    origin: '*',
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    credentials: true,
    optionsSuccessStatus: 204
};

app.use(cors(corsOptions));

const PORT = global.isTizenTube ? 8195 : 8085;
const apps = {
    "YouTube": {
        name: "YouTube",
        state: "stopped",
        allowStop: true,
        pid: null,
        additionalData: {},
        launch(launchData) {
            try {
                const tbPackageId = tizen.application.getAppInfo().packageId;
                tizen.application.launchAppControl(
                    new tizen.ApplicationControl(
                        "http://tizen.org/appcontrol/operation/view",
                        null,
                        null,
                        null,
                        [
                            new tizen.ApplicationControlData("module", [JSON.stringify(
                                {
                                    moduleName: '@reffixx/tizentubex',
                                    moduleType: 'npm',
                                    args: launchData || ''
                                }
                            )])
                        ]
                    ), `${tbPackageId}.${global.isTizenTube ? 'TizenTubeX' : 'TizenBrewStandalone'}`);
            } catch (_) { }
        }
    }
};

function safeGetCapability(uri, fallback) {
    try {
        if (typeof tizen !== 'undefined' && tizen.systeminfo && typeof tizen.systeminfo.getCapability === 'function') {
            const val = tizen.systeminfo.getCapability(uri);
            if (typeof val === 'string' && val.length > 0) return val;
        }
    } catch (_) { }
    return fallback;
}

const dialServer = new dial.Server({
    expressApp: app,
    port: PORT,
    prefix: "/dial",
    manufacturer: 'REFFIXX',
    modelName: 'TizenTubeX',
    friendlyName: `TizenTubeX (${safeGetCapability('http://tizen.org/system/model_name', 'TV')})`,
    uuid: uuid.v5(safeGetCapability('http://tizen.org/system/tizenid', 'tizentubex-default-id'), '9c4e7f21-6a83-4d90-b5e2-71c84a90e3f1'),
    delegate: {
        getApp(appName) {
            return apps[appName];
        },
        launchApp(appName, launchData, callback) {
            console.log(`Got request to launch ${appName} with launch data: ${launchData}`);
            const app = apps[appName];
            if (app) {
                const rawLaunchData = typeof launchData === 'string' ? launchData : '';
                const parsedData = rawLaunchData.split('&').reduce((acc, cur) => {
                    const parts = cur.split('=');
                    const key = parts[0];
                    const value = parts[1];

                    if (typeof value !== 'undefined') {
                        acc[key] = value;
                    } else {
                        acc[key] = '';
                    }

                    return acc;
                }, {});

                if (parsedData.yumi) {
                    app.additionalData = parsedData;
                    app.state = "running";
                    app.pid = app.pid || "run";
                    callback("");
                    return;
                }
                const wasRunning = app.state === "running";
                app.pid = app.pid || "run";
                app.state = "starting";
                if (!wasRunning || launchData) {
                    app.launch(launchData);
                }
                app.state = "running";
            }
            callback(app ? app.pid : "run");
        },
        stopApp(appName, pid, callback) {
            console.log(`Got request to stop ${appName} with pid: ${pid}`);
            const app = apps[appName];
            if (app && app.pid === pid) {
                app.pid = null;
                app.state = "stopped";
                callback(true);
            } else {
                callback(false);
            }
        }
    }
});

const dialInterval = setInterval(() => {
    try {
        if (typeof tizen === 'undefined' || !tizen.application || typeof tizen.application.getAppsContext !== 'function') return;
        tizen.application.getAppsContext((appsContext) => {
            try {
                const tbPackageId = tizen.application.getAppInfo().packageId;
                const runningApp = Array.isArray(appsContext)
                    ? appsContext.find(a => a.appId === `${tbPackageId}.${global.isTizenTube ? 'TizenTubeX' : 'TizenBrewStandalone'}`)
                    : null;
                if (!runningApp) {
                    apps["YouTube"].state = "stopped";
                    apps["YouTube"].pid = null;
                    apps["YouTube"].additionalData = {};
                }
            } catch (_) { }
        }, () => { });
    } catch (_) { }
}, 5000);
if (typeof dialInterval.unref === 'function') dialInterval.unref();

const dialHttpServer = app.listen(PORT, () => {
    dialServer.start();
});
if (dialHttpServer && typeof dialHttpServer.on === 'function') {
    dialHttpServer.on('error', () => { });
}
