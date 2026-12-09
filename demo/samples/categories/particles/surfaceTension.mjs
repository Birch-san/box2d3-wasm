import {Pane} from 'https://cdn.jsdelivr.net/npm/tweakpane@4.0.5/dist/tweakpane.min.js';
import ParticleSample from "./lib/particleSample.mjs";

// As the LiquidFun ParticlesSurfaceTension test: tensile particles form round drops, and the
// color mixing flag blends the colors of drops that merge.
export default class SurfaceTension extends ParticleSample{
	constructor(box2d, camera, debugDraw){
		super(box2d, camera, debugDraw);

		const { b2ParticleFlag } = this.box2d;
		const flags = b2ParticleFlag.b2_tensileParticle | b2ParticleFlag.b2_colorMixingParticle;

		this.CreateContainer( 2.0, 4.0 );
		this.CreateSystem( 0.04 );
		this.CreateCircle( -1.0, 2.5, 0.4, flags, 0, [ 255, 60, 60 ] );
		this.CreateCircle( 0.2, 3.0, 0.35, flags, 0, [ 60, 255, 60 ] );
		this.CreateBox( 1.2, 2.0, 0.35, 0.35, flags, 0, [ 60, 60, 255 ] );

		this.CreateUI();
	}

	CreateUI(){
		const {
			b2ParticleSystem_GetSurfaceTensionPressureStrength,
			b2ParticleSystem_SetSurfaceTensionPressureStrength,
			b2ParticleSystem_GetSurfaceTensionNormalStrength,
			b2ParticleSystem_SetSurfaceTensionNormalStrength,
		} = this.box2d;

		const container = document.getElementById('sample-settings');

		if(this.pane){
			this.pane.dispose();
		}

		this.pane = new Pane({
			title: 'Sample Settings',
			expanded: true,
			container
		});

		const PARAMS = {
			pressure: b2ParticleSystem_GetSurfaceTensionPressureStrength( this.m_systemId ),
			normal: b2ParticleSystem_GetSurfaceTensionNormalStrength( this.m_systemId ),
		};

		this.pane.addBinding(PARAMS, 'pressure', { step: 0.01, min: 0.0, max: 0.2 }).on('change', event => {
			b2ParticleSystem_SetSurfaceTensionPressureStrength( this.m_systemId, event.value );
		});
		this.pane.addBinding(PARAMS, 'normal', { step: 0.01, min: 0.0, max: 0.2 }).on('change', event => {
			b2ParticleSystem_SetSurfaceTensionNormalStrength( this.m_systemId, event.value );
		});
	}
}
