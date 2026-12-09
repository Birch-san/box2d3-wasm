import {Pane} from 'https://cdn.jsdelivr.net/npm/tweakpane@4.0.5/dist/tweakpane.min.js';
import ParticleSample from "./lib/particleSample.mjs";
import settings from '../../settings.mjs';

// As the LiquidFun Faucet test: an emitter creates particles with finite lifetimes. The system has a
// maximum particle count and destroys the oldest particle when it is full (destroyByAge).
// Particle colors fade as their remaining lifetime runs out (written through the color view).
export default class Faucet extends ParticleSample{
	constructor(box2d, camera, debugDraw){
		super(box2d, camera, debugDraw);

		const {
			b2DefaultBodyDef,
			b2CreateBody,
			b2DefaultShapeDef,
			b2Segment,
			b2CreateSegmentShape,
			b2MakeOffsetBox,
			b2CreatePolygonShape,
			b2Vec2,
			b2Rot_identity,
			b2DefaultParticleDef,
		} = this.box2d;

		this.CreateContainer( 2.0, 4.0 );

		const bodyDef = b2DefaultBodyDef();
		const groundId = b2CreateBody( this.m_worldId, bodyDef );
		const shapeDef = b2DefaultShapeDef();
		const spout = new b2Segment();
		spout.point1.Set( -2.0, 3.0 );
		spout.point2.Set( -1.3, 3.0 );
		b2CreateSegmentShape( groundId, shapeDef, spout );
		const cupCenter = new b2Vec2( 0.5, 0.4 );
		const cup = b2MakeOffsetBox( 0.05, 0.4, cupCenter, b2Rot_identity );
		b2CreatePolygonShape( groundId, shapeDef, cup );

		this.m_maxCount = 1200;
		this.m_emitRate = 8;
		this.CreateSystem( 0.04, (systemDef) => {
			systemDef.maxCount = this.m_maxCount;
			systemDef.destroyByAge = true;
		});

		this.m_particleDef = b2DefaultParticleDef();
		this.m_emitted = 0;

		cup.delete();
		cupCenter.delete();
		spout.delete();
		shapeDef.delete();
		bodyDef.delete();

		this.CreateUI();
	}

	Despawn(){
		this.m_particleDef.delete();
	}

	Emit(){
		const { b2ParticleSystem_CreateParticle } = this.box2d;

		const def = this.m_particleDef;
		for ( let i = 0; i < this.m_emitRate; ++i )
		{
			def.position.Set( -1.9 + this.Random( 0.0, 0.1 ), 3.3 + this.Random( -0.15, 0.15 ) );
			def.velocity.Set( 3.0, this.Random( -0.2, 0.2 ) );
			def.lifetime = this.Random( 2.0, 5.0 );
			def.color.Set( 40, 128 + ( this.m_emitted % 128 ), 255, 255 );
			b2ParticleSystem_CreateParticle( this.m_systemId, def );
			this.m_emitted += 1;
		}
	}

	Step(){
		const {
			b2ParticleSystem_GetExpirationTimes,
			b2ParticleSystem_ExpirationTimeToLifetime,
			b2ParticleSystem_GetColors,
		} = this.box2d;

		if ( settings.pause == false || settings.singleStep )
		{
			this.Emit();
		}

		super.Step();

		// fade particles in their last second; the views are fetched after the step
		const expirationTimes = b2ParticleSystem_GetExpirationTimes( this.m_systemId );
		const colors = b2ParticleSystem_GetColors( this.m_systemId );
		for ( let i = 0; i < expirationTimes.length; ++i )
		{
			if ( expirationTimes[i] > 0 )
			{
				const lifetime = b2ParticleSystem_ExpirationTimeToLifetime( this.m_systemId, expirationTimes[i] );
				colors[4 * i] = lifetime < 1.0 ? Math.round( 40 + 200 * ( 1.0 - Math.max( lifetime, 0.0 ) ) ) : 40;
			}
		}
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

		const PARAMS = { emitRate: this.m_emitRate, maxCount: this.m_maxCount };

		this.pane.addBinding(PARAMS, 'emitRate', {
			step: 1,
			min: 0,
			max: 32,
		}).on('change', event => {
			this.m_emitRate = event.value;
		});

		this.pane.addBinding(PARAMS, 'maxCount', {
			step: 100,
			min: 100,
			max: 5000,
		}).on('change', event => {
			this.m_maxCount = event.value;
			this.box2d.b2ParticleSystem_SetMaxParticleCount( this.m_systemId, this.m_maxCount );
		});
	}
}
