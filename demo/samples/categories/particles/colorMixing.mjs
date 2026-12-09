import {Pane} from 'https://cdn.jsdelivr.net/npm/tweakpane@4.0.5/dist/tweakpane.min.js';
import ParticleSample from "./lib/particleSample.mjs";

// Four blocks of colored water with the color mixing flag: contacting particles blend their colors.
export default class ColorMixing extends ParticleSample{
	constructor(box2d, camera, debugDraw){
		super(box2d, camera, debugDraw);

		camera.center = { x: 0.0, y: 1.5 };
		camera.zoom = 2.2;

		const { b2ParticleFlag } = this.box2d;

		this.CreateContainer( 2.0, 3.0 );
		this.CreateSystem( 0.04 );
		const colors = [ [ 255, 0, 0 ], [ 0, 255, 0 ], [ 0, 0, 255 ], [ 255, 255, 0 ] ];
		for ( let i = 0; i < 4; ++i )
		{
			this.CreateBox( -1.5 + 1.0 * i, 1.2 + 0.3 * ( i & 1 ), 0.45, 0.6, b2ParticleFlag.b2_colorMixingParticle, 0, colors[i] );
		}

		this.CreateUI();
	}

	CreateUI(){
		const {
			b2ParticleSystem_GetColorMixingStrength,
			b2ParticleSystem_SetColorMixingStrength,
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

		const PARAMS = { strength: b2ParticleSystem_GetColorMixingStrength( this.m_systemId ) };

		this.pane.addBinding(PARAMS, 'strength', { step: 0.05, min: 0.0, max: 1.0 }).on('change', event => {
			b2ParticleSystem_SetColorMixingStrength( this.m_systemId, event.value );
		});
	}
}
