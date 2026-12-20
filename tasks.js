/*!
 * ioBroker build tasks
 * Date: 2019-01-28
 */
'use strict';

const fs = require('node:fs');
const { exec } = require('node:child_process');
const { deleteFoldersRecursive, npmInstall, buildReact, copyFiles, patchHtmlFile } = require('@iobroker/build-tools');
const pkg = require('./package.json');
const ioPackage = require('./io-package.json');
const version = pkg?.version || ioPackage.common.version;

/** Directory of the admin/web React sources */
const SRC_ADMIN = `${__dirname}/src-admin`;
/** Directory of the vis-2 widget sources */
const SRC_WIDGETS = `${__dirname}/src-widgets`;
/** Directory of the device manager widget sources */
const SRC_DEVICES = `${__dirname}/src-devices`;
/** Directory of the JSON config custom component sources */
const SRC_CUSTOM = `${__dirname}/src-custom`;
/** Directory of the web component sources (`common.webComponents`) */
const SRC_WC = `${__dirname}/src-webcomponents`;

//TASKS
function clean() {
    deleteFoldersRecursive(`${__dirname}/admin`, ['blockly.js', 'jsonCustom.json']);
    deleteFoldersRecursive(`${__dirname}/www`);
}

async function copyAllFiles() {
    copyFiles(['src-admin/build/**/*', '!src-admin/build/index.html'], 'admin/');
    await patchHtmlFile(`${SRC_ADMIN}/build/index.html`);
    fs.copyFileSync(`${SRC_ADMIN}/build/index.html`, `${__dirname}/admin/index_m.html`);

    if (fs.existsSync(`${__dirname}/widgets/eventlist.html`)) {
        let code = fs.readFileSync(`${__dirname}/widgets/eventlist.html`).toString('utf8');
        code = code.replace(/version: "\d+\.\d+\.\d+"/g, `version: "${version}"`);
        fs.writeFileSync(`${__dirname}/widgets/eventlist.html`, code);
    }

    if (fs.existsSync(`${SRC_ADMIN}/build/index.html`)) {
        const code = fs.readFileSync(`${SRC_ADMIN}/build/index.html`).toString('utf8');
        fs.writeFileSync(`${__dirname}/admin/tab_m.html`, code);
    } else if (fs.existsSync(`${__dirname}/admin/index.html`)) {
        const code = fs.readFileSync(`${__dirname}/admin/index.html`).toString('utf8');
        fs.writeFileSync(`${__dirname}/admin/tab_m.html`, code);
    }

    copyFiles(['src-admin/build/**/*'], 'www/');
    if (fs.existsSync(`${__dirname}/www/index.html`)) {
        let code = fs.readFileSync(`${__dirname}/www/index.html`).toString('utf8');
        if (!code.includes('_socket/info.js')) {
            code = code.replace(
                '<link rel="manifest" href="./manifest.json"/>',
                '<link rel="manifest" href="./manifest.json"/><script type="text/javascript" src="../_socket/info.js"></script>',
            );
        }
        code = code.replace(
            '<script type="text/javascript" src="../../lib/js/socket.io.js"></script>',
            '<script type="text/javascript" src="../lib/js/socket.io.js"></script>',
        );
        fs.writeFileSync(`${__dirname}/www/index.html`, code);
    }
}
/**
 * Copies what the backend reads next to its compiled code: its words, and the font of the PDF report
 * (`build/lib/list2pdf.js` loads it from its own folder).
 */
function copyBackendFiles() {
    copyFiles(['src/i18n/**/*'], 'build/i18n/');
    copyFiles(['src/lib/DejaVuSans.ttf'], 'build/lib/');
}

/**
 * Copies the built vis-2 widgets into `widgets/eventlist/`.
 *
 * The vis-1 widget set lives in the same place - `widgets/eventlist.html` and the `css/` and `img/`
 * folders next to it - and must survive, so only the bundle of the previous build is removed.
 */
function copyWidgets() {
    deleteFoldersRecursive(`${__dirname}/widgets/eventlist/assets`);
    copyFiles(
        ['src-widgets/build/**/*', '!src-widgets/build/index.html'],
        'widgets/eventlist/',
    );
}

/**
 * Copies the built device manager widget into `admin/dm-widgets/`.
 *
 * `clean()` keeps only `blockly.js` and `jsonCustom.json` in `admin/`, so this has to run after the
 * admin build, not before it.
 */
function copyDevices() {
    copyFiles(['src-devices/build/**/*', '!src-devices/build/index.html'], 'admin/dm-widgets/');
    copyFiles(['src-devices/img/**/*'], 'admin/dm-widgets/');
    copyFiles(['src-devices/src/i18n/*.json'], 'admin/dm-widgets/i18n/');
}

/**
 * Copies the built custom component into `admin/custom/`.
 *
 * The component is loaded by the JSON config of the objects, together with the words of the admin
 * GUI - it uses the same labels. `clean()` keeps only `blockly.js` and `jsonCustom.json` in
 * `admin/`, so this has to run after the admin build, not before it.
 */
function copyCustom() {
    // vite puts the chunks into 'assets', and 'customComponents.js' loads them from there
    copyFiles(['src-custom/build/assets/*.js', 'src-custom/build/assets/*.map'], 'admin/custom/assets');
    copyFiles(['src-custom/build/customComponents.js*'], 'admin/custom');
    // the admin reads the manifest to see which component library this was built against
    copyFiles(['src-custom/build/mf-manifest.json'], 'admin/custom');
    copyFiles(['src-admin/src/i18n/*.json'], 'admin/custom/i18n');
}

/**
 * Copies the built web components into `admin/webcomponents/`: the modules and their manifests (`<name>.json`,
 * written and checked by the build).
 *
 * `clean()` keeps only `blockly.js` and `jsonCustom.json` in `admin/`, so this has to run after the admin build,
 * not before it.
 */
function copyWebComponents() {
    copyFiles(['src-webcomponents/build/*.js', 'src-webcomponents/build/*.json'], 'admin/webcomponents/');
}

/**
 * Runs `npm run build` in a folder, with its output
 *
 * @param {string} dir the folder
 * @returns {Promise<void>}
 */
function npmRunBuild(dir) {
    return new Promise((resolve, reject) => {
        const child = exec('npm run build', { cwd: dir }, error =>
            error ? reject(new Error(`Cannot build ${dir}: ${error.message}`)) : resolve(),
        );
        child.stdout?.pipe(process.stdout);
        child.stderr?.pipe(process.stderr);
    });
}

async function installIfNeeded(dir) {
    if (!fs.existsSync(`${dir}/node_modules`)) {
        await npmInstall(dir);
    }
}

async function buildAdmin() {
    clean();
    await installIfNeeded(SRC_ADMIN);
    await buildReact(SRC_ADMIN, { rootDir: __dirname, vite: true });
    await copyAllFiles();
}

async function buildWidgets() {
    deleteFoldersRecursive(`${SRC_WIDGETS}/build`);
    await installIfNeeded(SRC_WIDGETS);
    await buildReact(SRC_WIDGETS, { rootDir: __dirname, vite: true });
    copyWidgets();
}

async function buildDevices() {
    deleteFoldersRecursive(`${SRC_DEVICES}/build`);
    await installIfNeeded(SRC_DEVICES);
    await buildReact(SRC_DEVICES, { rootDir: __dirname, vite: true });
    copyDevices();
}

async function buildCustom() {
    deleteFoldersRecursive(`${SRC_CUSTOM}/build`);
    await installIfNeeded(SRC_CUSTOM);
    await buildReact(SRC_CUSTOM, { rootDir: __dirname, vite: true });
    copyCustom();
}

/**
 * The web components: one `vite build` per component, so that each one is ONE module file - see
 * `src-webcomponents/vite.config.ts`. `npm run build` there runs all of them.
 */
async function buildWebComponents() {
    deleteFoldersRecursive(`${__dirname}/admin/webcomponents`);
    deleteFoldersRecursive(`${SRC_WC}/build`);
    await installIfNeeded(SRC_WC);
    await npmRunBuild(SRC_WC);
    copyWebComponents();
}

async function main() {
    const onlyAdmin = process.argv.includes('--admin');
    const onlyWidgets = process.argv.includes('--widgets');
    const onlyDevices = process.argv.includes('--devices');
    const onlyCustom = process.argv.includes('--custom');
    const onlyWebComponents = process.argv.includes('--wc');
    const all = !onlyAdmin && !onlyWidgets && !onlyDevices && !onlyCustom && !onlyWebComponents;

    copyBackendFiles();

    if (all || onlyAdmin) {
        await buildAdmin();
    }
    if (all || onlyWidgets) {
        await buildWidgets();
    }
    if (all || onlyDevices) {
        await buildDevices();
    }
    if (all || onlyCustom) {
        await buildCustom();
    }
    if (all || onlyWebComponents) {
        await buildWebComponents();
    }
}

main().catch(e => {
    console.log(`Cannot build: ${e}`);
    process.exit(2);
});
