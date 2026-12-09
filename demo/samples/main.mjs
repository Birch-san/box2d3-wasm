import {Pane} from 'https://cdn.jsdelivr.net/npm/tweakpane@4.0.5/dist/tweakpane.min.js';

import Box2DFactory from 'box2d3-wasm';
import Box2DDoubleFactory from 'box2d3-wasm/double';
import Camera from '../utils/camera.mjs';
import DebugDrawRenderer from '../utils/debugDraw.mjs';
import Keyboard, { Key } from '../utils/keyboard.mjs';

import samples from './categories/list.mjs';
import settings from './settings.mjs';

const state = {
	mouseDown: false,
	mousePos: {x: 0, y: 0},
	mouseDownPos: {x: 0, y: 0},
	mouseJoint: null,
}

// Box2D module and debug draw renderer of the current sample. Samples run on the single precision
// build unless they declare `static precision = 'double'` (large worlds), each module loads on first use.
let box2d = null;
let debugDraw = null;
const runtimes = {};
let sample = null;
let sampleLoading = false;
let sampleUrl = './categories/events/sensorFunnel.mjs';
let sampleName = null;
let pane = null;

const params = new URLSearchParams(window.location.search);
if(params.has('sample')){
	const sampleName = params.get('sample');
	const paths = Object.values(samples).flatMap(category => Object.values(category));
	const sample = paths.find((url) => url.includes(sampleName));
	if(sample){
		sampleUrl = sample;
	}
}

const canvas = document.getElementById("demo-canvas");
const ctx = canvas.getContext("2d");

const camera = new Camera({autoResize: true, controls: true, canvas});

function getRuntime(precision){
	runtimes[precision] ??= (async () => {
		const factory = precision === 'double' ? Box2DDoubleFactory : Box2DFactory;
		const module = await factory({
			pthreadCount: navigator.hardwareConcurrency || 4,
		});
		const renderer = new DebugDrawRenderer(module, ctx, {
			pixelToMeters: settings.ptm,
			maxDebugDrawCommands: settings.maxDebugDrawCommands,
			debugMemory: settings.debugWASMMemory,
		});
		return { box2d: module, debugDraw: renderer };
	})();
	return runtimes[precision];
}

async function loadSample(url) {
	if(sampleLoading){
		return;
	}
	sampleLoading = true;

	if(sample){
		sample.Destroy();
		sample = null;
	}

	sampleUrl = url;
	sampleName = url.slice(13);
	window.history.pushState({}, sampleName, `?sample=${sampleName}`);

	const module = await import(url);
	const runtime = await getRuntime(module.default.precision ?? 'single');
	box2d = runtime.box2d;
	debugDraw = runtime.debugDraw;
	debugDraw.debugMemory = settings.debugWASMMemory;

	sample = new module.default(box2d, camera, debugDraw);
	// samples may change the draw flags in settings (e.g. settings.drawJoints = false), like upstream samples do
	updateDebugDrawFlags();
	addUI();

	sampleLoading = false;
}

const debugDrawFlagKeys = ['drawShapes', 'drawJoints', 'drawJointExtras', 'drawBounds', 'drawMass', 'drawBodyNames', 'drawContacts', 'drawGraphColors', 'drawContactFeatures', 'drawContactNormals', 'drawContactForces', 'drawFrictionForces', 'drawIslands', 'drawParticles'];
function updateDebugDrawFlags(){
	const debugDrawFlags = {};
	debugDrawFlagKeys.forEach((key) => {
		debugDrawFlags[key] = settings[key];
	});
	debugDraw.SetFlags(debugDrawFlags);
}

async function initialize(){
	const maxThreads = navigator.hardwareConcurrency || 4;

	settings.workerCount = Math.min(4, maxThreads);

	await getRuntime('single');

	requestAnimationFrame(update);

	Keyboard.Init();

	loadSample(sampleUrl);

	addUI();
	addControls();
}

const PARAMS = {};

function addUI(){
	PARAMS.pause = settings.pause,
	PARAMS.sleep = settings.enableSleep,
	PARAMS['warm starting'] = settings.enableWarmStarting,
	PARAMS.continuous = settings.enableContinuous,
	PARAMS['bounce iters'] = settings.restitutionIterations,
	PARAMS['bounce propagation'] = settings.enableRestitutionPropagation,
	PARAMS.profile = settings.profile,
	PARAMS['wasm memory'] = settings.debugWASMMemory,
	PARAMS.workers = settings.workerCount

	if(pane){
		pane.refresh();
		return;
	}

	const container = document.getElementById('main-settings');

	pane = new Pane({
		title: 'Main Settings',
		expanded: true,
		container,
	});

	const tab = pane.addTab({
		pages: [
			{title: 'Controls'},
			{title: 'Samples'},
		],
	});

	const main = tab.pages[0];

	main.addBinding(PARAMS, 'pause').on('change', (event) => {
		settings.pause = event.value;
	});

	main.addBinding(PARAMS, 'sleep').on('change', (event) => {
		settings.enableSleep = event.value;
	});

	main.addBinding(PARAMS, 'warm starting').on('change', (event) => {
		settings.enableWarmStarting = event.value;
	});

	main.addBinding(PARAMS, 'continuous').on('change', (event) => {
		settings.enableContinuous = event.value;
	});

	main.addBinding(PARAMS, 'bounce iters', {
		step: 1,
		min: 0,
		max: 8,
	}).on('change', (event) => {
		settings.restitutionIterations = event.value;
	});

	main.addBinding(PARAMS, 'bounce propagation').on('change', (event) => {
		settings.enableRestitutionPropagation = event.value;
	});

	main.addBinding(PARAMS, 'profile').on('change', (event) => {
		settings.profile = event.value;
	});

	main.addBinding(PARAMS, 'wasm memory').on('change', (event) => {
		settings.debugWASMMemory = event.value;
		if (debugDraw) debugDraw.debugMemory = event.value;
		document.body.style.setProperty('--wasm-memory', `${event.value ? 1 : 0}`);
	});

	main.addBinding(PARAMS, 'workers', {
		step: 1,
		min: 1,
		max: navigator.hardwareConcurrency || 4,
	}).on('change', event => {
		settings.workerCount = event.value;
		loadSample(sampleUrl);
	});

	main.addButton({
		title: 'single step',
	}).on('click', () => {
		settings.singleStep = true;
	});

	// debug draw settings
	const debugDrawFolder = main.addFolder({
		title: 'debugdraw',
		expanded: false,
	});
	debugDrawFlagKeys.forEach((key) => {
		debugDrawFolder.addBinding(settings, key).on('change', updateDebugDrawFlags);
	});

	const samplesTab = tab.pages[1];
	Object.keys(samples).forEach((type) => {
		// add folder for each sample
		const folder = samplesTab.addFolder({
			title: type,
			expanded: false,
		});

		Object.keys(samples[type]).forEach((sample) => {
			const url = samples[type][sample];
			folder.addButton({
				title: sample,
			}).on('click', () => {
				loadSample(url);
			});
		});
	});

	const githubSourceButton = document.createElement('button');
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("height", "32");
	svg.setAttribute("width", "32");
	svg.setAttribute("viewBox", "0 0 24 24");
	githubSourceButton.appendChild(svg);
	svg.innerHTML = '<path d="M12 1C5.923 1 1 5.923 1 12c0 4.867 3.149 8.979 7.521 10.436.55.096.756-.233.756-.522 0-.262-.013-1.128-.013-2.049-2.764.509-3.479-.674-3.699-1.292-.124-.317-.66-1.293-1.127-1.554-.385-.207-.936-.715-.014-.729.866-.014 1.485.797 1.691 1.128.99 1.663 2.571 1.196 3.204.907.096-.715.385-1.196.701-1.471-2.448-.275-5.005-1.224-5.005-5.432 0-1.196.426-2.186 1.128-2.956-.111-.275-.496-1.402.11-2.915 0 0 .921-.288 3.024 1.128a10.193 10.193 0 0 1 2.75-.371c.936 0 1.871.123 2.75.371 2.104-1.43 3.025-1.128 3.025-1.128.605 1.513.221 2.64.111 2.915.701.77 1.127 1.747 1.127 2.956 0 4.222-2.571 5.157-5.019 5.432.399.344.743 1.004.743 2.035 0 1.471-.014 2.654-.014 3.025 0 .289.206.632.756.522C19.851 20.979 23 16.854 23 12c0-6.077-4.922-11-11-11Z" fill="#fff"></path>';
	githubSourceButton.title = "View source on GitHub";
	Object.assign(githubSourceButton.style, {
		position: 'absolute',
		display: 'flex',
		border: 'none',
		background: 'none',
		padding: '0',
		bottom: '24px',
		right: '24px',
		marginBottom: 'calc(48px * var(--wasm-memory, 1))',
		cursor: 'pointer',
	});
	githubSourceButton.addEventListener('click', () => {
		const githubBaseUrl = 'https://github.com/Birch-san/box2d3-wasm/blob/main/demo/samples/';
		const githubUrl = `${githubBaseUrl}${sampleUrl.slice(2)}`;
		window.open(githubUrl, '_blank');
	});
	document.body.appendChild(githubSourceButton);
}

function onPointerDown(event){
	state.mouseDown = true;
	state.mousePos = {x: event.clientX, y: event.clientY};
	state.mouseDownPos = {x: event.clientX, y: event.clientY};
	const idleClickTime = 100;
	setTimeout(() => {
		const maxMovementForClick = 10;
		if (
			state.mouseDown
			&& Math.abs(state.mousePos.x - state.mouseDownPos.x) < maxMovementForClick
			&& Math.abs(state.mousePos.y - state.mouseDownPos.y) < maxMovementForClick
		) {
			const p = camera.convertScreenToWorld(state.mousePos);
			const worldPos = new box2d.b2Pos(p.x, p.y);
			const interacting = sample?.MouseDown(worldPos);
			worldPos.delete();
			// block camera controls if interacting with the sample
			canvas.blockTouchCameraControls = interacting;
		}
	}, idleClickTime);
}

function onPointerMove(event){
	state.mousePos = {x: event.clientX, y: event.clientY};
	const p = camera.convertScreenToWorld(state.mousePos);
	const worldPos = new box2d.b2Pos(p.x, p.y);
	sample?.MouseMove(worldPos);
	worldPos.delete();
}

function onPointerUp(event){
	state.mouseDown = false;
	delete canvas.blockTouchCameraControls;
	sample?.MouseUp();
}

function addControls(){
	canvas.addEventListener('pointerdown', onPointerDown);
	canvas.addEventListener('pointerup', onPointerUp);
	canvas.addEventListener('pointermove', onPointerMove);
}

let lastFrameTime = 0;
let frame = 0;
let frameTime = 0;

let m_textLine = 0;

function DrawString(x, y, text){
	const fontHeight = 14 * Math.min(window.devicePixelRatio || 1, 2);
	ctx.font = `${fontHeight}px Arial`;
	ctx.fillStyle = 'rgba(230, 153, 153, 1)';
	ctx.fillText(text, x, y + fontHeight);
	const linePadding = 2;
	m_textLine += fontHeight + linePadding;
	return m_textLine;
}

function drawBasicStats(stepTime, stepCount){
	const fontHeight = 12 * Math.min(window.devicePixelRatio || 1, 2);
	ctx.font = `${fontHeight}px sans-serif`;
	ctx.fillStyle = 'rgba(163, 232, 163, 1)';
	const cx = camera.center.x.toFixed(2);
	const cy = camera.center.y.toFixed(2);
	const cz = camera.zoom.toFixed(2);
	ctx.fillText(`${stepTime.toFixed(2)}ms - step ${stepCount} - camera (${cx}, ${cy}, ${cz})`, 5, canvas.height - fontHeight / 2);
}

function update(timestamp) {
    const deltaTime = timestamp - lastFrameTime;

	m_textLine = 0;

	if(Keyboard.IsPressed(Key.R)){
		loadSample(sampleUrl);
	}

	if(Keyboard.IsPressed(Key.P)){
		settings.pause = !settings.pause;
	}

    if (deltaTime >= settings.maxFrameTime) {
		ctx.clearRect(0, 0, canvas.width, canvas.height);

		if(sample){
			const start = performance.now();
			sample.Step()
			const end = performance.now();

			DrawString(5, m_textLine, sampleName);
			sample?.UpdateUI(DrawString, m_textLine);

			frameTime = end - start;

			lastFrameTime = timestamp - (deltaTime % settings.maxFrameTime);
			frame++;

			drawBasicStats(frameTime, sample.m_stepCount);
		}

		Keyboard.Update();
    }

    requestAnimationFrame(update);
}


initialize();
