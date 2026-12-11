import {Pane} from 'https://cdn.jsdelivr.net/npm/tweakpane@4.0.5/dist/tweakpane.min.js';
import ParticleSample from "./lib/particleSample.mjs";

// As the LiquidFun DamBreak test: a block of water collapses in a closed box. A smaller particle
// radius gives many more particles (0.01 is about 16,000).
// The info line reads the zero copy velocity view every frame to compute the mean particle speed.
export default class DamBreak extends ParticleSample{
	constructor(box2d, camera, debugDraw){
		super(box2d, camera, debugDraw);

		this.m_radius = 0.04;
		this.m_iterations = 1;

		this.CreateContainer( 2.0, 4.0 );
		this.CreateScene();
		this.CreateUI();
	}

	CreateScene(){
		const {
			b2DestroyParticleSystem,
			b2ParticleSystem_SetIterationCount,
			b2ParticleFlag,
		} = this.box2d;

		if ( this.m_systemId !== null )
		{
			b2DestroyParticleSystem( this.m_systemId );
		}

		this.CreateSystem( this.m_radius );
		b2ParticleSystem_SetIterationCount( this.m_systemId, this.m_iterations );
		this.CreateBox( -1.2, 1.3, 0.75, 1.25, b2ParticleFlag.b2_waterParticle, 0, [ 40, 120, 255 ] );
	}

	UpdateUI(DrawString, m_textLine){
		const { b2ParticleSystem_GetVelocities } = this.box2d;

		// fetch the view every frame: the step re-sorts the particles and may move the buffer
		const velocities = b2ParticleSystem_GetVelocities( this.m_systemId );
		let sum = 0.0;
		for ( let i = 0; i < velocities.length; i += 2 )
		{
			sum += Math.hypot( velocities[i], velocities[i + 1] );
		}
		const count = velocities.length / 2;
		m_textLine = DrawString(5, m_textLine, `mean particle speed ${( count > 0 ? sum / count : 0 ).toFixed(3)} m/s`);
		return super.UpdateUI(DrawString, m_textLine);
	}

	CreateUI(){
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
			radius: this.m_radius,
			iterations: this.m_iterations,
		};

		this.pane.addBinding(PARAMS, 'radius', {
			options: { '0.04': 0.04, '0.02': 0.02, '0.01': 0.01 },
		}).on('change', event => {
			this.m_radius = event.value;
			this.CreateScene();
		});

		this.pane.addBinding(PARAMS, 'iterations', {
			step: 1,
			min: 1,
			max: 8,
		}).on('change', event => {
			this.m_iterations = event.value;
			this.box2d.b2ParticleSystem_SetIterationCount( this.m_systemId, this.m_iterations );
		});

		this.pane.addButton({ title: 'Reset' }).on('click', () => this.CreateScene());
	}
}
