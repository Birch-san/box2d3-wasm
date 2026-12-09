import ParticleSample from "./lib/particleSample.mjs";

// Water with an elastic group, a rigid solid group, a spring capsule and floating bodies, as the
// "Soup" scene of the Box2D particle samples. The info line shows the rigid group's aggregates.
export default class Soup extends ParticleSample{
	constructor(box2d, camera, debugDraw){
		super(box2d, camera, debugDraw);

		const {
			b2ParticleFlag,
			b2ParticleGroupFlag,
			b2ShapeProxy,
			b2MakeRot,
			b2DefaultBodyDef,
			b2CreateBody,
			b2BodyType,
			b2DefaultShapeDef,
			b2Circle,
			b2CreateCircleShape,
			b2ShapeProxy_SetPoints,
		} = this.box2d;

		const { b2_waterParticle, b2_elasticParticle, b2_springParticle } = b2ParticleFlag;
		const { b2_rigidParticleGroup, b2_solidParticleGroup } = b2ParticleGroupFlag;

		this.CreateContainer( 2.5, 4.0 );
		this.CreateSystem( 0.04 );
		this.CreateBox( 0.0, 0.65, 2.45, 0.6, b2_waterParticle, 0, [ 40, 120, 255 ] );
		this.m_elasticId = this.CreateBox( -1.2, 2.2, 0.3, 0.3, b2_elasticParticle, 0, [ 60, 220, 60 ] );
		this.m_rigidId = this.CreateCircle( 0.3, 2.6, 0.3, b2_waterParticle, b2_rigidParticleGroup | b2_solidParticleGroup, [ 230, 60, 60 ] );

		// a capsule of spring particles: two points with a radius
		const capsule = new b2ShapeProxy();
		b2ShapeProxy_SetPoints( capsule, [ { x: -0.35, y: 0.0 }, { x: 0.35, y: 0.0 } ] );
		capsule.radius = 0.12;
		this.CreateGroup( capsule, 1.5, 2.2, b2_springParticle, 0, [ 240, 200, 40 ], (groupDef) => {
			const rotation = b2MakeRot( 0.4 );
			groupDef.rotation = rotation;
			rotation.delete();
		});
		capsule.delete();

		this.CreateDynamicBox( -2.0, 2.8, 0.25, 0.15, 0.5 );

		const bodyDef = b2DefaultBodyDef();
		bodyDef.type = b2BodyType.b2_dynamicBody;
		bodyDef.position.Set( 1.0, 3.4 );
		const circleId = b2CreateBody( this.m_worldId, bodyDef );
		const shapeDef = b2DefaultShapeDef();
		shapeDef.density = 0.6;
		const circle = new b2Circle();
		circle.radius = 0.2;
		b2CreateCircleShape( circleId, shapeDef, circle );

		circle.delete();
		shapeDef.delete();
		bodyDef.delete();
	}

	UpdateUI(DrawString, m_textLine){
		const {
			b2ParticleGroup_IsValid,
			b2ParticleGroup_GetCenter,
			b2ParticleGroup_GetAngularVelocity,
			b2ParticleGroup_GetMass,
			b2ParticleSystem_GetTriadCount,
			b2ParticleSystem_GetPairCount,
		} = this.box2d;

		if ( b2ParticleGroup_IsValid( this.m_rigidId ) )
		{
			const center = b2ParticleGroup_GetCenter( this.m_rigidId );
			m_textLine = DrawString(5, m_textLine, `rigid group: mass ${b2ParticleGroup_GetMass( this.m_rigidId ).toFixed(3)}, center (${center.x.toFixed(2)}, ${center.y.toFixed(2)}), angular velocity ${b2ParticleGroup_GetAngularVelocity( this.m_rigidId ).toFixed(2)}`);
			center.delete();
		}
		m_textLine = DrawString(5, m_textLine, `elastic triads ${b2ParticleSystem_GetTriadCount( this.m_systemId )}, spring pairs ${b2ParticleSystem_GetPairCount( this.m_systemId )}`);
		return super.UpdateUI(DrawString, m_textLine);
	}
}
